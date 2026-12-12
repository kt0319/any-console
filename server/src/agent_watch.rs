//! ターミナルセッションのエージェント状態判定。
//!
//! 状態は working / idle / blocked の3値。判定の優先順は hooks > screen manifest > 画面差分
//! （`resolve_session_state`。hooks との合成は `collect_agent_states` 側）。

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::sync::Mutex as AsyncMutex;

use crate::foreground::ForegroundInspector;
use crate::screen_manifest::{
    Manifest, ManifestStore, ADOPTED_STATES, STATE_BLOCKED, STATE_IDLE, STATE_WORKING,
};
use crate::state::AppState;

const AGENT_WATCH_POLL_INTERVAL_SEC: u64 = 2;
/// hook の working を画面側の idle で打ち消すまでの猶予。hook 受信直後は画面の描画が追いついていないことがある。
const STALE_HOOK_MIN_AGE: Duration = Duration::from_secs(10);
/// 要求ごとの判定（remote）で前回キャプチャを引き継ぐ上限。これより空くと、画面差分が
/// 離れた2時点の比較になり working の誤判定を生むため、前回分を捨てる。
const ON_DEMAND_CARRY_MAX_AGE: Duration = Duration::from_secs(30);

/// 可視ペインの内容からセッション状態を判定する純関数。
///
/// - 前回ポーリングから出力が変化していれば working（スピナー等の動きも拾う）
/// - 画面が静止していれば idle
pub fn classify_agent_state(capture: &str, prev_capture: Option<&str>) -> &'static str {
    match prev_capture {
        Some(prev) if prev != capture => STATE_WORKING,
        _ => STATE_IDLE,
    }
}

/// エージェント状態の判定元。デバッグ表示用に「どの経路で決まったか」を
/// 状態そのものとは別に保持する（`docs/DECISIONS.md` 参照）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentStateSource {
    /// Claude Code 等のhookから明示的にレポートされた状態（`agent_hooks`）。
    Hook,
    /// `agent_manifests/` のTOMLルールで判定された状態。
    Manifest,
    /// manifestが無い/確定しない場合の画面差分フォールバック。
    ScreenDiff,
}

impl AgentStateSource {
    pub fn as_str(&self) -> &'static str {
        match self {
            AgentStateSource::Hook => "hook",
            AgentStateSource::Manifest => "manifest",
            AgentStateSource::ScreenDiff => "screen",
        }
    }
}

/// 画面差分と screen manifest を統合してセッション状態を決める。
///
/// 既知エージェント（manifest が特定済み）は manifest 判定
/// （blocked / working / idle）を優先し、確定しない場合
/// （ルール不一致・unknown・skip_state_update）は画面差分の結果を使う。
pub fn resolve_session_state(
    capture: &str,
    prev_capture: Option<&str>,
    manifest: Option<&Manifest>,
    pane_title: &str,
) -> (String, AgentStateSource) {
    let diff_state = classify_agent_state(capture, prev_capture).to_string();
    if let Some(manifest) = manifest {
        if let Some(manifest_state) =
            crate::screen_manifest::evaluate_state(manifest, capture, pane_title, "")
        {
            if ADOPTED_STATES.contains(&manifest_state.as_str()) {
                return (manifest_state, AgentStateSource::Manifest);
            }
        }
    }
    (diff_state, AgentStateSource::ScreenDiff)
}

/// hook が working のまま取り残されたかを判定する純関数。Claude Code はユーザーの中断時に
/// Stop hook を呼ばず、非同期送信の順序が入れ替わって working が後着することもある。
fn is_stale_hook_working(
    hooked: &str,
    hook_age: Duration,
    screen_unchanged: bool,
    manifest: Option<&Manifest>,
    capture: &str,
    pane_title: &str,
) -> bool {
    hooked == STATE_WORKING
        && hook_age >= STALE_HOOK_MIN_AGE
        && screen_unchanged
        && manifest
            .and_then(|m| crate::screen_manifest::evaluate_state(m, capture, pane_title, ""))
            .is_some_and(|state| state == STATE_IDLE)
}

/// blocked（許可待ち）への遷移かどうかを判定する純関数。直前が既に blocked
/// だった場合は false（画面差分等で同じ blocked が続けて評価されても、
/// 実際に許可待ちへ入った瞬間の1回だけ通知したいため）。
fn entered_blocked(new_state: &str, prev_state: Option<&str>) -> bool {
    new_state == STATE_BLOCKED && prev_state != Some(STATE_BLOCKED)
}

/// 前回配信から状態が変わったセッションだけを取り出す純関数。
fn diff_states(
    previous: &HashMap<String, String>,
    current: &HashMap<String, String>,
) -> HashMap<String, String> {
    current
        .iter()
        .filter(|(id, state)| previous.get(id.as_str()).map(|s| s.as_str()) != Some(state.as_str()))
        .map(|(id, state)| (id.clone(), state.clone()))
        .collect()
}

/// `sources` は session_id → 判定元文字列（"hook"/"manifest"/"screen"）。
/// `states` に無いキーは無視し、`states` にあって `sources` に無いキーは
/// 空文字を送る（デバッグ表示側は空文字を「不明」として扱えばよい）。
fn states_payload(states: &HashMap<String, String>, sources: &HashMap<String, String>) -> Value {
    let entries: Vec<Value> = states
        .iter()
        .map(|(session_id, state)| {
            json!({
                "session_id": session_id,
                "state": state,
                "source": sources.get(session_id).cloned().unwrap_or_default(),
            })
        })
        .collect();
    json!({"type": "agent_states", "states": entries})
}

fn phrase_notify_payload(session_id: &str, phrase: &str, workspace: Option<&str>) -> Value {
    json!({
        "type": "phrase_notify",
        "session_id": session_id,
        "phrase": phrase,
        "workspace": workspace,
    })
}

fn phrase_notify_clear_payload(session_id: &str) -> Value {
    json!({"type": "phrase_notify_clear", "session_id": session_id})
}

/// フレーズ通知の検出→猶予判定の状態を保持する。
#[derive(Default)]
pub struct PhraseNotifyTracker {
    detected_at: HashMap<String, f64>,
    notified: HashSet<String>,
    ws_notified: HashSet<String>,
}

impl PhraseNotifyTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// `(should_push, should_clear_ws)` を返す。
    ///
    /// should_push: notify_phrase 検出から grace_sec 秒アクティビティが無ければ
    /// true。should_clear_ws: 検出後にアクティビティがあり push を見送った瞬間に
    /// true（タブ通知マークを取り消すタイミングとしてそのまま使う）。
    pub fn should_notify_phrase(
        &mut self,
        session_id: &str,
        notify_phrase: &str,
        capture: &str,
        changed: bool,
        now: f64,
        grace_sec: f64,
    ) -> (bool, bool) {
        if notify_phrase.is_empty() || !capture.contains(notify_phrase) {
            self.detected_at.remove(session_id);
            self.notified.remove(session_id);
            return (false, false);
        }
        if self.notified.contains(session_id) {
            return (false, false);
        }
        if !self.detected_at.contains_key(session_id) {
            // 初検出。フレーズ出現自体による変化は無視し、これ以降の変化だけを見る。
            self.detected_at.insert(session_id.to_string(), now);
            return (false, false);
        }
        if changed {
            // 検出後に画面が動いた = 見ていた とみなし、このフレーズ出現では通知しない。
            self.detected_at.remove(session_id);
            self.notified.insert(session_id.to_string());
            return (false, true);
        }
        if now - self.detected_at[session_id] >= grace_sec {
            self.notified.insert(session_id.to_string());
            self.detected_at.remove(session_id);
            return (true, false);
        }
        (false, false)
    }

    /// タブの通知マーク用の判定。push と違い「見ていたか」の推測猶予を待たず、
    /// 検出したポーリング周期で即座に true を返す（見れば消える表示のため
    /// 誤検知コストが低い）。フレーズが画面から消えたら次の出現でまた通知できる
    /// ようリセットする。
    pub fn should_ws_notify_phrase(
        &mut self,
        session_id: &str,
        notify_phrase: &str,
        capture: &str,
    ) -> bool {
        if notify_phrase.is_empty() || !capture.contains(notify_phrase) {
            self.ws_notified.remove(session_id);
            return false;
        }
        if self.ws_notified.contains(session_id) {
            return false;
        }
        self.ws_notified.insert(session_id.to_string());
        true
    }

    /// ポーリング1周期の終わりに、消えたセッションの残留状態を掃除する。
    pub fn prune(&mut self, live_session_ids: &HashSet<String>) {
        self.detected_at.retain(|k, _| live_session_ids.contains(k));
        self.notified.retain(|k| live_session_ids.contains(k));
        self.ws_notified.retain(|k| live_session_ids.contains(k));
    }
}

/// `collect_agent_states` の戻り値。
pub struct CollectedStates {
    /// session_id → state。tmux コマンド自体が失敗した場合は None
    /// （呼び出し元は直前のスナップショットを保持し、空で上書きしない）。
    pub states: Option<HashMap<String, String>>,
    /// session_id → 判定元（"hook"/"manifest"/"screen"）。`states` と同じ
    /// タイミングでNone/Someが揃う（デバッグ表示専用、フォールバック時の
    /// スナップショット保持ロジックはstatesと共用する）。
    pub state_sources: Option<HashMap<String, String>>,
    /// プッシュ通知すべき (session_id, phrase, workspace) のリスト（猶予あり）。
    pub notifications: Vec<(String, String, Option<String>)>,
    /// タブの通知マーク配信用の同形式のリスト（猶予なし・即時）。
    pub ws_notifications: Vec<(String, String, Option<String>)>,
    /// push を『見ていた』とみなして見送った session_id のリスト
    /// （タブ通知マークを出していれば同じ理由で取り消す）。
    pub ws_clear_session_ids: Vec<String>,
    /// 今回のポーリングで blocked に遷移した (session_id, workspace) のリスト。
    /// phrase 通知と異なり猶予は設けない（許可待ちは検知即時に知らせたいため）。
    pub blocked_notifications: Vec<(String, Option<String>)>,
}

/// エージェント特定。プロセス名で当たらなければ前面ジョブの argv で再照合する。
///
/// 戻り値の argvs はラッパー照合のために取得した場合のみ非 None
/// （ジョブ照合で再利用し、前面ジョブ取得の二重実行を避ける）。
async fn detect_manifest(
    store: &ManifestStore,
    pane_command: &str,
    pane_pid: i64,
    inspector: &mut ForegroundInspector,
) -> (Option<Arc<Manifest>>, Option<Vec<Vec<String>>>) {
    if let Some(manifest) = store.identify_agent(Some(pane_command)) {
        return (Some(manifest), None);
    }
    if pane_pid <= 0 {
        return (None, None);
    }
    let argvs = inspector.argvs(pane_pid as i32).await;
    let manifest = store.identify_agent_from_argvs(&argvs);
    (manifest, Some(argvs))
}

/// セッションを起動したジョブ定義から notify_phrase を引く（ジョブ無しは空文字）。
fn job_notify_phrase(state: &AppState, workspace: Option<&str>, job_name: Option<&str>) -> String {
    let Some(job_name) = job_name else {
        return String::new();
    };
    let entry = match workspace {
        Some(ws) if !ws.is_empty() => crate::jobs_common::serialize_workspace_jobs(state, ws)
            .get(job_name)
            .cloned(),
        _ => crate::jobs_common::load_common_jobs_data(state)
            .get(job_name)
            .cloned(),
    };
    entry
        .and_then(|e| {
            e.get("notify_phrase")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_default()
}

/// 全ターミナルセッションの状態を判定して返す（ポーリング1周期分）。
///
/// `last_capture` / `tracker` はポーリングループが自身のローカル変数として
/// 周期をまたいで保持する。
pub async fn collect_agent_states(
    state: &AppState,
    manifest_store: &ManifestStore,
    last_capture: &mut HashMap<String, String>,
    last_pane_size: &mut HashMap<String, (i64, i64)>,
    tracker: &mut PhraseNotifyTracker,
    prev_states: &HashMap<String, String>,
    now: f64,
) -> CollectedStates {
    let Some(session_ids) = crate::tmux::list_session_ids(&state.paths.tmux_prefix).await else {
        return CollectedStates {
            states: None,
            state_sources: None,
            notifications: Vec::new(),
            ws_notifications: Vec::new(),
            ws_clear_session_ids: Vec::new(),
            blocked_notifications: Vec::new(),
        };
    };

    let mut states = HashMap::new();
    let mut state_sources = HashMap::new();
    let mut notifications = Vec::new();
    let mut ws_notifications = Vec::new();
    let mut ws_clear_session_ids = Vec::new();
    let mut blocked_notifications = Vec::new();
    let grace_sec = crate::settings::notification_grace_sec(&state.config) as f64;
    // manifest 判定・ジョブ照合用の (前面プロセス名, タイトル, シェル PID, cwd)。
    // 周期あたり tmux 1 回で全取得。前面ジョブの argv は必要になったときだけ
    // inspector 経由で取得する。
    let pane_meta = crate::tmux::list_pane_meta().await;
    let mut inspector = ForegroundInspector::new();

    for session_id in &session_ids {
        let tmux_name = state.paths.tmux_session_name(session_id);
        let Some(capture) = crate::tmux::capture_visible_pane(&tmux_name).await else {
            continue;
        };
        let (workspace, job_name) = crate::session_autotag::session_meta(state, session_id).await;
        let (pane_command, pane_title, pane_pid, pane_path, pane_size) = pane_meta
            .get(&tmux_name)
            .cloned()
            .unwrap_or_else(|| (String::new(), String::new(), 0, String::new(), (0, 0)));
        let workspace =
            crate::session_autotag::resolve_workspace(state, session_id, workspace, &pane_path)
                .await;
        let notify_phrase = job_notify_phrase(state, workspace.as_deref(), job_name.as_deref());
        let prev_capture = last_capture.get(session_id).cloned();

        // tmux はアタッチ中クライアントの端末幅に合わせてペイン内容を再フローするため、リサイズだけで
        // capture-pane の全文が変わる。リサイズ検知周期は画面差分によるworking判定を1周期だけ抑制する。
        let resized = last_pane_size
            .get(session_id)
            .is_some_and(|prev| *prev != pane_size);
        let diff_prev_capture = if resized {
            None
        } else {
            prev_capture.as_deref()
        };

        // hooks 由来の状態が新鮮ならそれを最優先し、manifest 評価は省略する
        // （エージェント特定・argv 取得はジョブ照合が必要になれば遅延実行される）。
        // ただし画面が止まっている working は取り残しを疑い、manifest と突き合わせる。
        let mut argvs: Option<Vec<Vec<String>>> = None;
        let mut hooked = crate::agent_hooks::hook_state_with_age(state, session_id);
        let screen_unchanged = diff_prev_capture == Some(capture.as_str());
        if let Some((hook_value, age)) = &hooked {
            if hook_value == STATE_WORKING && *age >= STALE_HOOK_MIN_AGE && screen_unchanged {
                let (manifest, a) =
                    detect_manifest(manifest_store, &pane_command, pane_pid, &mut inspector).await;
                argvs = a;
                if is_stale_hook_working(
                    hook_value,
                    *age,
                    screen_unchanged,
                    manifest.as_deref(),
                    &capture,
                    &pane_title,
                ) {
                    // 残すと、入力欄への打鍵で画面が動いた時に working へ戻ってしまう。
                    crate::agent_hooks::clear_session(state, session_id);
                    hooked = None;
                }
            }
        }
        let (new_state, source) = match hooked {
            Some((hooked, _)) => (hooked, AgentStateSource::Hook),
            None => {
                let (manifest, a) =
                    detect_manifest(manifest_store, &pane_command, pane_pid, &mut inspector).await;
                argvs = a.or(argvs);
                resolve_session_state(
                    &capture,
                    diff_prev_capture,
                    manifest.as_deref(),
                    &pane_title,
                )
            }
        };
        if entered_blocked(&new_state, prev_states.get(session_id).map(String::as_str)) {
            blocked_notifications.push((session_id.clone(), workspace.clone()));
        }
        states.insert(session_id.clone(), new_state);
        state_sources.insert(session_id.clone(), source.as_str().to_string());

        crate::session_autotag::maybe_autotag_job(
            state,
            session_id,
            workspace.as_deref(),
            job_name.as_deref(),
            pane_pid,
            argvs,
            &mut inspector,
        )
        .await;

        let changed = prev_capture.as_deref().is_some_and(|p| p != capture);
        let (should_push, should_clear_ws) = tracker.should_notify_phrase(
            session_id,
            &notify_phrase,
            &capture,
            changed,
            now,
            grace_sec,
        );
        if should_push {
            notifications.push((session_id.clone(), notify_phrase.clone(), workspace.clone()));
        }
        if should_clear_ws {
            ws_clear_session_ids.push(session_id.clone());
        }
        if tracker.should_ws_notify_phrase(session_id, &notify_phrase, &capture) {
            ws_notifications.push((session_id.clone(), notify_phrase, workspace));
        }
        last_capture.insert(session_id.clone(), capture);
        last_pane_size.insert(session_id.clone(), pane_size);
    }

    let live: HashSet<String> = states.keys().cloned().collect();
    last_capture.retain(|k, _| live.contains(k));
    last_pane_size.retain(|k, _| live.contains(k));
    tracker.prune(&live);

    CollectedStates {
        states: Some(states),
        state_sources: Some(state_sources),
        notifications,
        ws_notifications,
        ws_clear_session_ids,
        blocked_notifications,
    }
}

/// 要求ごとの判定（`collect_states_on_demand`）が持ち越す前回キャプチャ。
#[derive(Default)]
struct OnDemandCarry {
    last_capture: HashMap<String, String>,
    last_pane_size: HashMap<String, (i64, i64)>,
    collected_at: Option<Instant>,
}

fn carry_expired(collected_at: Option<Instant>, now: Instant) -> bool {
    collected_at.is_none_or(|at| now.duration_since(at) > ON_DEMAND_CARRY_MAX_AGE)
}

/// ポーリング間で持ち越す状態。1つのロックでまとめて扱い、停止時のリセットを原子的にする。
#[derive(Default)]
struct PollCarry {
    last_capture: HashMap<String, String>,
    /// リサイズ検知用の前回ペインサイズ（`collect_agent_states` 参照）。
    last_pane_size: HashMap<String, (i64, i64)>,
    tracker: PhraseNotifyTracker,
    /// 前回配信した状態一式（`states_payload` の差分計算・新規接続への
    /// 即時スナップショット送信に使う）。
    last_states: HashMap<String, String>,
    /// 前回配信した判定元一式（`last_states` と同じキー集合を保つ。デバッグ表示専用）。
    last_state_sources: HashMap<String, String>,
}

/// agent_watch の常駐ポーリングタスクとポーリング間で持ち越す状態を保持する。
pub struct AgentWatchState {
    poll_task: crate::util::SupervisedTask,
    carry: AsyncMutex<PollCarry>,
    on_demand_carry: AsyncMutex<OnDemandCarry>,
}

impl AgentWatchState {
    pub fn new() -> Self {
        Self {
            poll_task: crate::util::SupervisedTask::new(),
            carry: AsyncMutex::new(PollCarry::default()),
            on_demand_carry: AsyncMutex::new(OnDemandCarry::default()),
        }
    }
}

impl Default for AgentWatchState {
    fn default() -> Self {
        Self::new()
    }
}

/// ブラウザ未接続でもポーリングに頼らず状態を求める（remote API 用）。前回キャプチャを
/// 要求間で引き継ぎ、画面が止まっている取り残し working を hook の TTL を待たずに破棄できるようにする。
pub async fn collect_states_on_demand(state: &AppState) -> HashMap<String, String> {
    let mut carry = state.agent_watch.on_demand_carry.lock().await;
    if carry_expired(carry.collected_at, Instant::now()) {
        carry.last_capture.clear();
        carry.last_pane_size.clear();
    }
    let OnDemandCarry {
        last_capture,
        last_pane_size,
        collected_at,
    } = &mut *carry;
    let collected = collect_agent_states(
        state,
        &state.manifest_store,
        last_capture,
        last_pane_size,
        &mut PhraseNotifyTracker::new(),
        &HashMap::new(),
        crate::util::now_epoch_f64(),
    )
    .await;
    *collected_at = Some(Instant::now());
    collected.states.unwrap_or_default()
}

fn has_push_subscriptions(state: &AppState) -> bool {
    crate::push::has_subscriptions(&state.paths.data_dir)
}

/// 購読開始時に呼ぶ（status stream WS ハンドラから）。ポーリングタスクが
/// 動いていなければ起動する。
pub fn ensure_tasks(state: &Arc<AppState>) {
    state
        .agent_watch
        .poll_task
        .ensure(|| tokio::spawn(poll_loop(state.clone())));
}

/// 購読解除時に呼ぶ。全体の購読者（`StatusStreamState`）・push subscription が
/// どちらも無ければタスクを停止する。
pub fn maybe_stop_tasks(state: &Arc<AppState>) {
    if state.status_stream.subscriber_count() > 0 || has_push_subscriptions(state) {
        return;
    }
    state.agent_watch.poll_task.stop();
    // タスク停止時にポーリング間の持ち越し状態も破棄する（次回起動時は
    // まっさらな状態から再構築する）。
    let state = state.clone();
    tokio::spawn(async move {
        *state.agent_watch.carry.lock().await = PollCarry::default();
    });
}

/// 新規接続への即時スナップショット。既知の状態が無ければ None（何も送らない）。
pub async fn initial_snapshot(state: &Arc<AppState>) -> Option<Value> {
    let carry = state.agent_watch.carry.lock().await;
    if carry.last_states.is_empty() {
        None
    } else {
        Some(states_payload(
            &carry.last_states,
            &carry.last_state_sources,
        ))
    }
}

async fn poll_loop(state: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_secs(AGENT_WATCH_POLL_INTERVAL_SEC)).await;
        if state.status_stream.subscriber_count() == 0 && !has_push_subscriptions(&state) {
            return;
        }
        let now = crate::util::now_epoch_f64();
        let mut carry_guard = state.agent_watch.carry.lock().await;
        let carry = &mut *carry_guard;
        let collected = collect_agent_states(
            &state,
            &state.manifest_store,
            &mut carry.last_capture,
            &mut carry.last_pane_size,
            &mut carry.tracker,
            &carry.last_states,
            now,
        )
        .await;
        let Some(states) = collected.states else {
            // tmux コマンド自体が一時的に失敗。直前のスナップショットを保持して
            // 次の周期に委ね、状態を空で上書きしない。
            continue;
        };
        let sources = collected.state_sources.unwrap_or_default();
        let changed = diff_states(&carry.last_states, &states);
        for (session_id, new_state) in &changed {
            let source = sources.get(session_id).map(String::as_str).unwrap_or("");
            tracing::info!("agent state session={session_id} state={new_state} source={source}");
        }
        carry.last_states = states;
        carry.last_state_sources = sources;
        let sources_snapshot = carry.last_state_sources.clone();
        // 以降の配信中に新規接続の initial_snapshot を待たせない。
        drop(carry_guard);
        if !changed.is_empty() {
            state
                .status_stream
                .broadcast(states_payload(&changed, &sources_snapshot));
        }
        // タブの通知マークは見れば消える表示なので、push の猶予を待たず検出即時に配信する。
        for (session_id, phrase, workspace) in &collected.ws_notifications {
            state.status_stream.broadcast(phrase_notify_payload(
                session_id,
                phrase,
                workspace.as_deref(),
            ));
        }
        // push を『見ていた』とみなして見送った session は、出していたタブ通知マークも取り消す。
        for session_id in &collected.ws_clear_session_ids {
            state
                .status_stream
                .broadcast(phrase_notify_clear_payload(session_id));
        }
        for (session_id, phrase, workspace) in &collected.notifications {
            let body = match workspace {
                Some(w) => format!("{w}: {phrase}"),
                None => phrase.clone(),
            };
            crate::push::spawn_push_notification(
                &state,
                "Phrase detected",
                body,
                format!("/?session={session_id}"),
                "phrase",
                Some(session_id.clone()),
            );
        }
        // blocked（許可待ち）遷移は phrase と異なり猶予を設けず即時 push する
        // （入力待ちは早く気づけるほど良いため）。
        for (session_id, workspace) in &collected.blocked_notifications {
            let body = match workspace {
                Some(w) => format!("{w}: waiting for your input"),
                None => "waiting for your input".to_string(),
            };
            crate::push::spawn_push_notification(
                &state,
                "Agent blocked",
                body,
                format!("/?session={session_id}"),
                "blocked",
                Some(session_id.clone()),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn carry_expired_when_never_collected_or_too_old() {
        let now = Instant::now();
        assert!(carry_expired(None, now));
        assert!(!carry_expired(Some(now), now));
        let old = now - ON_DEMAND_CARRY_MAX_AGE - Duration::from_secs(1);
        assert!(carry_expired(Some(old), now));
    }

    fn map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn output_change_is_working() {
        assert_eq!(
            classify_agent_state("spinner /", Some("spinner -")),
            STATE_WORKING
        );
    }

    #[test]
    fn static_screen_is_idle() {
        let text = "$ ls\nREADME.md\n$ ";
        assert_eq!(classify_agent_state(text, Some(text)), STATE_IDLE);
    }

    #[test]
    fn first_poll_is_idle() {
        assert_eq!(classify_agent_state("anything", None), STATE_IDLE);
    }

    #[test]
    fn only_changed_entries_are_returned() {
        let prev = map(&[("a", "working"), ("b", "idle")]);
        let cur = map(&[("a", "working"), ("b", "working"), ("c", "idle")]);
        assert_eq!(
            diff_states(&prev, &cur),
            map(&[("b", "working"), ("c", "idle")])
        );
    }

    #[test]
    fn removed_sessions_are_not_reported() {
        let prev = map(&[("a", "working")]);
        let cur = HashMap::new();
        assert!(diff_states(&prev, &cur).is_empty());
    }

    #[test]
    fn working_to_blocked_is_entered_blocked() {
        assert!(entered_blocked("blocked", Some("working")));
    }

    #[test]
    fn idle_to_blocked_is_entered_blocked() {
        assert!(entered_blocked("blocked", Some("idle")));
    }

    #[test]
    fn first_seen_blocked_is_entered_blocked() {
        assert!(entered_blocked("blocked", None));
    }

    #[test]
    fn staying_blocked_is_not_entered_blocked() {
        assert!(!entered_blocked("blocked", Some("blocked")));
    }

    #[test]
    fn non_blocked_state_is_not_entered_blocked() {
        assert!(!entered_blocked("working", Some("idle")));
        assert!(!entered_blocked("idle", Some("blocked")));
    }

    #[test]
    fn states_payload_shape() {
        let payload = states_payload(&map(&[("s1", "idle")]), &map(&[("s1", "hook")]));
        assert_eq!(
            payload,
            json!({"type": "agent_states", "states": [{"session_id": "s1", "state": "idle", "source": "hook"}]})
        );
    }

    /// statesにあってsourcesに無いキーは空文字（"不明"）で送る。
    #[test]
    fn states_payload_missing_source_falls_back_to_empty_string() {
        let payload = states_payload(&map(&[("s1", "idle")]), &HashMap::new());
        assert_eq!(payload["states"][0]["source"], "");
    }

    #[test]
    fn phrase_notify_payload_shape() {
        let payload = phrase_notify_payload("s1", "done!", Some("my-ws"));
        assert_eq!(
            payload,
            json!({"type": "phrase_notify", "session_id": "s1", "phrase": "done!", "workspace": "my-ws"})
        );
    }

    #[test]
    fn phrase_notify_payload_workspace_none_is_preserved() {
        let payload = phrase_notify_payload("s1", "done!", None);
        assert_eq!(payload["workspace"], Value::Null);
    }

    #[test]
    fn phrase_notify_clear_payload_shape() {
        assert_eq!(
            phrase_notify_clear_payload("s1"),
            json!({"type": "phrase_notify_clear", "session_id": "s1"})
        );
    }

    fn bundled_store() -> (ManifestStore, tempfile::TempDir) {
        let manifest_dir =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../agent_manifests");
        let dir = tempfile::tempdir().unwrap();
        (ManifestStore::new(manifest_dir, dir.path()), dir)
    }

    #[test]
    fn claude_permission_prompt_marks_blocked() {
        let (store, _dir) = bundled_store();
        let claude = store.identify_agent(Some("claude")).unwrap();
        let screen = "Running command...\n\
             ──────────────────────────────\n\
             Do you want to proceed?\n\
             ❯ 1. Yes\n  2. No\nesc to cancel\n";
        assert_eq!(
            resolve_session_state(screen, None, Some(&claude), ""),
            ("blocked".to_string(), AgentStateSource::Manifest)
        );
    }

    #[test]
    fn hook_working_is_stale_only_when_screen_is_static_and_idle() {
        let (store, _dir) = bundled_store();
        let manifest = store.identify_agent(Some("claude")).unwrap();
        let prompt = "⎿  Interrupted by user\n\n──────────\n❯ \n──────────\n";
        let stale = |hooked: &str, age: u64, unchanged: bool, title: &str| {
            is_stale_hook_working(
                hooked,
                Duration::from_secs(age),
                unchanged,
                Some(&manifest),
                prompt,
                title,
            )
        };
        assert!(stale(STATE_WORKING, 30, true, "✳ task"));
        assert!(!stale(STATE_WORKING, 3, true, "✳ task"));
        assert!(!stale(STATE_WORKING, 30, false, "✳ task"));
        assert!(!stale(STATE_WORKING, 30, true, "⠂ task"));
        assert!(!stale(STATE_BLOCKED, 30, true, "✳ task"));
    }

    #[test]
    fn blocked_overrides_working_screen_diff() {
        let (store, _dir) = bundled_store();
        let claude = store.identify_agent(Some("claude")).unwrap();
        let base = "──────────────────────────────\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nesc to cancel\n";
        let next = format!("{base}tick\n");
        assert_eq!(
            resolve_session_state(&next, Some(base), Some(&claude), ""),
            ("blocked".to_string(), AgentStateSource::Manifest)
        );
    }

    #[test]
    fn unknown_agent_keeps_diff_based_state() {
        let screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\nesc to cancel\n";
        assert_eq!(
            resolve_session_state(screen, None, None, ""),
            ("idle".to_string(), AgentStateSource::ScreenDiff)
        );
    }

    #[test]
    fn manifest_idle_overrides_screen_diff() {
        let (store, _dir) = bundled_store();
        let claude = store.identify_agent(Some("claude")).unwrap();
        let box_ = "──────────\n❯ \n──────────\n";
        let prev = format!("output tick 1\n{box_}");
        let cur = format!("output tick 2\n{box_}");
        assert_eq!(
            resolve_session_state(&cur, Some(&prev), Some(&claude), ""),
            ("idle".to_string(), AgentStateSource::Manifest)
        );
    }

    #[test]
    fn osc_title_spinner_marks_working_on_static_screen() {
        let (store, _dir) = bundled_store();
        let claude = store.identify_agent(Some("claude")).unwrap();
        let screen = "static output";
        assert_eq!(
            resolve_session_state(screen, Some(screen), Some(&claude), "⠋ Thinking…"),
            ("working".to_string(), AgentStateSource::Manifest)
        );
    }

    #[test]
    fn no_phrase_present_never_notifies() {
        let mut tracker = PhraseNotifyTracker::new();
        let (push, clear) =
            tracker.should_notify_phrase("s1", "done", "still running", false, 0.0, 20.0);
        assert_eq!((push, clear), (false, false));
        assert!(!tracker.should_ws_notify_phrase("s1", "done", "still running"));
    }

    #[test]
    fn first_detection_does_not_push_immediately() {
        let mut tracker = PhraseNotifyTracker::new();
        let (push, clear) = tracker.should_notify_phrase("s1", "done", "done!", false, 100.0, 20.0);
        assert_eq!((push, clear), (false, false));
    }

    #[test]
    fn grace_period_elapsed_without_activity_pushes() {
        let mut tracker = PhraseNotifyTracker::new();
        tracker.should_notify_phrase("s1", "done", "done!", false, 100.0, 20.0);
        let (push, clear) = tracker.should_notify_phrase("s1", "done", "done!", false, 121.0, 20.0);
        assert_eq!((push, clear), (true, false));
        // 通知済みなので、以後は同じフレーズが出続けても再通知しない
        let (push2, _) = tracker.should_notify_phrase("s1", "done", "done!", false, 200.0, 20.0);
        assert!(!push2);
    }

    #[test]
    fn activity_after_detection_suppresses_and_clears() {
        let mut tracker = PhraseNotifyTracker::new();
        tracker.should_notify_phrase("s1", "done", "done!", false, 100.0, 20.0);
        let (push, clear) =
            tracker.should_notify_phrase("s1", "done", "done! tick", true, 105.0, 20.0);
        assert_eq!((push, clear), (false, true));
        // 見送った後、フレーズが再検出されればまた新規検出として扱う
        let (push2, _) =
            tracker.should_notify_phrase("s1", "done", "done! tick2", true, 106.0, 20.0);
        assert!(!push2);
    }

    #[test]
    fn phrase_disappearing_resets_detection() {
        let mut tracker = PhraseNotifyTracker::new();
        tracker.should_notify_phrase("s1", "done", "done!", false, 100.0, 20.0);
        tracker.should_notify_phrase("s1", "done", "no phrase here", false, 105.0, 20.0);
        // 消えた後に再出現すれば、また初検出扱いになる（即座には通知しない）
        let (push, _) = tracker.should_notify_phrase("s1", "done", "done!", false, 106.0, 20.0);
        assert!(!push);
    }

    #[test]
    fn ws_notify_fires_immediately_and_only_once_per_appearance() {
        let mut tracker = PhraseNotifyTracker::new();
        assert!(tracker.should_ws_notify_phrase("s1", "done", "done!"));
        assert!(!tracker.should_ws_notify_phrase("s1", "done", "done! still here"));
        assert!(!tracker.should_ws_notify_phrase("s1", "done", "gone now"));
        assert!(tracker.should_ws_notify_phrase("s1", "done", "done! again"));
    }

    #[test]
    fn prune_removes_stale_sessions() {
        let mut tracker = PhraseNotifyTracker::new();
        tracker.should_notify_phrase("s1", "done", "done!", false, 100.0, 20.0);
        tracker.should_ws_notify_phrase("s2", "done", "done!");
        tracker.prune(&HashSet::from(["s2".to_string()]));
        // s1 の検出時刻は消えているので、再検出扱いになり即座には通知しない
        let (push, _) = tracker.should_notify_phrase("s1", "done", "done!", false, 100.5, 20.0);
        assert!(!push);
    }
}

/// `collect_agent_states` の実 tmux 統合テスト。純粋ロジック側（`PhraseNotifyTracker`
/// 等）は上の `tests` モジュールで検証済みのため、ここでは配線（tmux 問い合わせ →
/// 状態判定 → 自動紐付け → 通知判定）が実際の tmux・TerminalRegistry・config と
/// 噛み合っていることを確認する。
#[cfg(test)]
mod collect_agent_states_tests {
    use super::*;
    use serde_json::json;

    /// テストが作った実tmuxセッションを、assert の panic でも確実に kill する RAII ガード。
    /// `Drop` は同期のため `tmux kill-session` をブロッキングで直接叩く（ベストエフォート）。
    struct TmuxSessionGuard(String);

    impl Drop for TmuxSessionGuard {
        fn drop(&mut self) {
            let _ = std::process::Command::new("tmux")
                .args(["kill-session", "-t", &self.0])
                .output();
        }
    }

    fn test_state() -> (AppState, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        // 並行テストで tmux セッション名が衝突しないようランごとにランダム化する。
        let prefix = format!("ac-awtest-{}-", crate::util::token_hex(4));
        let state = crate::state::test_app_state(dir.path(), &prefix, 1000);
        (state, dir)
    }

    async fn create_session(
        state: &AppState,
        workspace_path: Option<&str>,
        workspace: Option<&str>,
        job_name: Option<&str>,
    ) -> String {
        let (session_id, _) = state
            .create_terminal_session(crate::terminal_session::NewSessionSpec {
                workspace_path: workspace_path.map(str::to_string),
                workspace: workspace.map(str::to_string),
                job_name: job_name.map(str::to_string),
                ..Default::default()
            })
            .await
            .expect("session should be created");
        let tmux_name = state.paths.tmux_session_name(&session_id);
        assert!(
            crate::tmux::wait_pane_ready(&tmux_name, crate::tmux::TMUX_PANE_READY_TIMEOUT_SEC)
                .await
        );
        session_id
    }

    #[tokio::test]
    async fn zero_sessions_returns_empty_states() {
        if crate::tmux::skip_if_no_tmux() {
            return;
        }
        let (state, dir) = test_state();
        let store = ManifestStore::new(dir.path().join("agent_manifests"), dir.path());
        let mut last_capture = HashMap::new();
        let mut last_pane_size = HashMap::new();
        let mut tracker = PhraseNotifyTracker::new();
        let result = collect_agent_states(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &HashMap::new(),
            0.0,
        )
        .await;
        assert_eq!(result.states, Some(HashMap::new()));
        assert!(result.notifications.is_empty());
    }

    #[tokio::test]
    async fn activity_between_polls_toggles_working_and_idle() {
        if crate::tmux::skip_if_no_tmux() {
            return;
        }
        let (state, dir) = test_state();
        let store = ManifestStore::new(dir.path().join("agent_manifests"), dir.path());
        let session_id = create_session(&state, None, None, None).await;
        let tmux_name = state.paths.tmux_session_name(&session_id);
        let _guard = TmuxSessionGuard(tmux_name.clone());

        let mut last_capture = HashMap::new();
        let mut last_pane_size = HashMap::new();
        let mut tracker = PhraseNotifyTracker::new();

        // 初回ポーリング: 比較対象が無いので idle。
        let r1 = collect_agent_states(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &HashMap::new(),
            0.0,
        )
        .await;
        assert_eq!(
            r1.states
                .as_ref()
                .unwrap()
                .get(&session_id)
                .map(String::as_str),
            Some(STATE_IDLE)
        );

        // 画面を変化させる。tmuxの再描画待ちは固定sleepでなく収束までポーリングする（最大2秒、100msごと）。
        assert!(crate::tmux::send_keys_to_tmux(&tmux_name, "echo activity-marker", true).await);
        let mut now = 1.0;
        let got = poll_state(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &session_id,
            STATE_WORKING,
            &mut now,
        )
        .await;
        assert_eq!(got.as_deref(), Some(STATE_WORKING));

        // 画面が静止すれば idle に戻る。
        let got = poll_state(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &session_id,
            STATE_IDLE,
            &mut now,
        )
        .await;
        assert_eq!(got.as_deref(), Some(STATE_IDLE));
    }

    /// ペイン内容が`needle`を含み、かつ連続captureが一致して安定するまで待つ（最大`timeout`、50msごと）。
    /// send-keys 直後の固定sleepでは、プロンプト再描画の途中を拾って「アクティビティあり」と誤検知するため。
    async fn wait_for_stable_capture(tmux_name: &str, needle: &str, timeout: std::time::Duration) {
        // starship/powerlevel10k等が起動時にspawnした非同期の子プロセスが任意のタイミングで書き込むため、
        // 連続一致の回数を増やして長い静穏窓を要求する。
        const REQUIRED_STABLE_MATCHES: u32 = 6;
        const POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(150);

        let deadline = tokio::time::Instant::now() + timeout;
        let mut prev: Option<String> = None;
        let mut stable_count = 0u32;
        loop {
            let capture = crate::tmux::capture_visible_pane(tmux_name)
                .await
                .unwrap_or_default();
            if capture.contains(needle) {
                if prev.as_deref() == Some(capture.as_str()) {
                    stable_count += 1;
                    if stable_count >= REQUIRED_STABLE_MATCHES {
                        return;
                    }
                } else {
                    stable_count = 0;
                }
                prev = Some(capture);
            } else {
                stable_count = 0;
            }
            if tokio::time::Instant::now() >= deadline {
                panic!(
                    "wait_for_stable_capture: '{needle}' が {timeout:?} 以内に安定表示されなかった（最終capture: {prev:?}）"
                );
            }
            tokio::time::sleep(POLL_INTERVAL).await;
        }
    }

    /// 最新の状態を返すまで最大2秒（100msごと）ポーリングする（実tmuxの
    /// タイミング依存によるテストのflakinessを避けるためのテスト専用ヘルパー）。
    #[allow(clippy::too_many_arguments)]
    async fn poll_state(
        state: &AppState,
        store: &ManifestStore,
        last_capture: &mut HashMap<String, String>,
        last_pane_size: &mut HashMap<String, (i64, i64)>,
        tracker: &mut PhraseNotifyTracker,
        session_id: &str,
        expected: &str,
        now: &mut f64,
    ) -> Option<String> {
        let mut last = None;
        for _ in 0..20 {
            let result = collect_agent_states(
                state,
                store,
                last_capture,
                last_pane_size,
                tracker,
                &HashMap::new(),
                *now,
            )
            .await;
            *now += 1.0;
            last = result.states.and_then(|s| s.get(session_id).cloned());
            if last.as_deref() == Some(expected) {
                return last;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        last
    }

    /// resize（capture-pane の再フローで全文が変わるが、実際の出力は何も
    /// 変わっていない）だけでは working に化けないことを確認する
    /// （リサイズ検知して1周期だけ画面差分を抑制する仕組みの回帰ガード）。
    #[tokio::test]
    async fn resize_between_polls_does_not_flip_to_working() {
        if crate::tmux::skip_if_no_tmux() {
            return;
        }
        let (state, dir) = test_state();
        let store = ManifestStore::new(dir.path().join("agent_manifests"), dir.path());
        let session_id = create_session(&state, None, None, None).await;
        let tmux_name = state.paths.tmux_session_name(&session_id);
        let _guard = TmuxSessionGuard(tmux_name.clone());

        let mut last_capture = HashMap::new();
        let mut last_pane_size = HashMap::new();
        let mut tracker = PhraseNotifyTracker::new();

        // 初回ポーリング: 比較対象が無いので idle。
        let r1 = collect_agent_states(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &HashMap::new(),
            0.0,
        )
        .await;
        assert_eq!(
            r1.states
                .as_ref()
                .unwrap()
                .get(&session_id)
                .map(String::as_str),
            Some(STATE_IDLE)
        );

        // 実際の出力は変えず、ペイン幅だけ変える（80 → 40。tmux が内容を
        // 再フローするため capture-pane -p の全文は変わる）。
        assert!(crate::subprocess::run_tmux_cmd(&[
            "resize-window",
            "-t",
            &tmux_name,
            "-x",
            "40",
            "-y",
            "24",
        ])
        .await
        .is_some_and(|r| r.success()));
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;

        let r2 = collect_agent_states(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &HashMap::new(),
            1.0,
        )
        .await;
        assert_eq!(
            r2.states
                .as_ref()
                .unwrap()
                .get(&session_id)
                .map(String::as_str),
            Some(STATE_IDLE),
            "resize alone must not be reported as working"
        );
    }

    #[tokio::test]
    async fn notify_phrase_via_cached_session_waits_for_grace_period() {
        if crate::tmux::skip_if_no_tmux() {
            return;
        }
        let (state, dir) = test_state();
        let store = ManifestStore::new(dir.path().join("agent_manifests"), dir.path());

        let mut jobs = serde_json::Map::new();
        jobs.insert(
            "agent".to_string(),
            json!({"label": "agent", "command": "claude", "notify_phrase": "FINISHED"}),
        );
        crate::jobs_common::save_common_jobs_data(&state, jobs).unwrap();
        state
            .config
            .save_global_section("notifications", json!({"phrase_notify_grace_sec": 0}))
            .unwrap();

        let session_id = create_session(&state, None, None, Some("agent")).await;
        let tmux_name = state.paths.tmux_session_name(&session_id);
        let _guard = TmuxSessionGuard(tmux_name.clone());
        // starship/powerlevel10k等のプロンプト再描画による誤検知を避けるため、
        // env -i の最小sh + 固定PS1で、コマンド入力以外では画面が変化しないようにする。
        assert!(
            crate::tmux::send_keys_to_tmux(&tmux_name, "exec env -i PS1='TEST$ ' /bin/sh", true)
                .await
        );
        assert!(crate::tmux::send_keys_to_tmux(&tmux_name, "echo FINISHED", true).await);
        // 高負荷下ではプロンプト再描画が3秒を超えうるため猶予を10秒にする（安定すれば即return）。
        wait_for_stable_capture(&tmux_name, "FINISHED", std::time::Duration::from_secs(10)).await;

        let mut last_capture = HashMap::new();
        let mut last_pane_size = HashMap::new();
        let mut tracker = PhraseNotifyTracker::new();

        // 初検出のポーリングでは通知しない。
        let r1 = collect_agent_states(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &HashMap::new(),
            100.0,
        )
        .await;
        assert!(r1.notifications.is_empty());
        assert!(r1
            .ws_notifications
            .iter()
            .any(|(id, phrase, _)| id == &session_id && phrase == "FINISHED"));

        // 画面が変わらないまま次のポーリング → 猶予(0)経過で通知される。
        let r2 = collect_agent_states(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &HashMap::new(),
            100.5,
        )
        .await;
        assert!(r2
            .notifications
            .iter()
            .any(|(id, phrase, _)| id == &session_id && phrase == "FINISHED"));
    }

    #[tokio::test]
    async fn workspace_auto_bind_via_cwd() {
        if crate::tmux::skip_if_no_tmux() {
            return;
        }
        let (state, dir) = test_state();
        let store = ManifestStore::new(dir.path().join("agent_manifests"), dir.path());

        let ws_dir = dir.path().join("proj");
        std::fs::create_dir_all(&ws_dir).unwrap();
        // macOSの /tmp・/var はシンボリックリンクで、tmuxの pane_current_path は realpath 解決済みのため、
        // tempdir を canonicalize して比較を揃える。
        let ws_dir_canonical = std::fs::canonicalize(&ws_dir).unwrap();
        let mut cfg = state.config.load_all();
        cfg.insert(
            "proj".to_string(),
            json!({"name": "proj", "path": ws_dir_canonical.to_string_lossy()}),
        );
        state.config.save_all(&cfg).unwrap();

        let session_id = create_session(&state, Some(ws_dir.to_str().unwrap()), None, None).await;
        let tmux_name = state.paths.tmux_session_name(&session_id);
        let _guard = TmuxSessionGuard(tmux_name.clone());

        // Linux の pane_current_path はシェル起動直後だと tmux サーバの cwd を
        // 返すことがあり、pane_current_command の出現だけでは cwd 確定を保証しない。
        let expected_cwd = ws_dir_canonical.to_string_lossy().to_string();
        let mut cwd_settled = false;
        for _ in 0..100 {
            if crate::tmux::get_session_cwd(&tmux_name).await.as_deref()
                == Some(expected_cwd.as_str())
            {
                cwd_settled = true;
                break;
            }
            tokio::time::sleep(Duration::from_secs_f64(
                crate::tmux::TMUX_PANE_POLL_INTERVAL_SEC,
            ))
            .await;
        }
        assert!(
            cwd_settled,
            "pane_current_path did not become {expected_cwd}"
        );

        let mut rx = state.status_stream.tx.subscribe();
        let mut last_capture = HashMap::new();
        let mut last_pane_size = HashMap::new();
        let mut tracker = PhraseNotifyTracker::new();
        let result = collect_agent_states(
            &state,
            &store,
            &mut last_capture,
            &mut last_pane_size,
            &mut tracker,
            &HashMap::new(),
            0.0,
        )
        .await;
        assert!(result.states.unwrap().contains_key(&session_id));

        let cached = state.terminal_registry.get(&session_id).await.unwrap();
        assert_eq!(cached.lock().await.workspace.as_deref(), Some("proj"));

        let broadcast = rx.recv().await.unwrap();
        assert_eq!(broadcast["type"], "session_workspace_bound");
        assert_eq!(broadcast["session_id"], session_id);
        assert_eq!(broadcast["workspace"], "proj");
    }

    #[tokio::test]
    async fn job_auto_tag_via_foreground_argv() {
        if crate::tmux::skip_if_no_tmux() {
            return;
        }
        let (state, dir) = test_state();
        let store = ManifestStore::new(dir.path().join("agent_manifests"), dir.path());

        let mut jobs = serde_json::Map::new();
        jobs.insert(
            "long-sleep".to_string(),
            json!({"label": "Long Sleep", "command": "sleep 987654321"}),
        );
        crate::jobs_common::save_common_jobs_data(&state, jobs).unwrap();

        let session_id = create_session(&state, None, None, None).await;
        let tmux_name = state.paths.tmux_session_name(&session_id);
        // sleepプロセスはセッションと一緒にこのガードのkillで後始末される。
        let _guard = TmuxSessionGuard(tmux_name.clone());
        assert!(crate::tmux::send_keys_to_tmux(&tmux_name, "sleep 987654321", true).await);

        let mut rx = state.status_stream.tx.subscribe();
        let mut last_capture = HashMap::new();
        let mut last_pane_size = HashMap::new();
        let mut tracker = PhraseNotifyTracker::new();
        let cached = state.terminal_registry.get(&session_id).await.unwrap();
        // foregroundがsleepへ切り替わるまでポーリングする。新規シェルのプロンプト初期化が遅い環境では
        // 数秒かかるため150回=15秒まで許容する。
        let mut tagged = false;
        for i in 0..150 {
            collect_agent_states(
                &state,
                &store,
                &mut last_capture,
                &mut last_pane_size,
                &mut tracker,
                &HashMap::new(),
                i as f64,
            )
            .await;
            if cached.lock().await.job_name.as_deref() == Some("long-sleep") {
                tagged = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        assert!(tagged, "job was not auto-tagged within the timeout");

        let broadcast = rx.recv().await.unwrap();
        assert_eq!(broadcast["type"], "session_job_bound");
        assert_eq!(broadcast["job_name"], "long-sleep");
    }
}
