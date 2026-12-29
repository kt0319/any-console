export const DRAG_THRESHOLD = 15;
// 意図しない分割を防ぐため、分割ドロップゾーンを出すまでドラッグを続ける時間
export const SPLIT_DROP_ZONE_DELAY_MS = 500;
export const LONG_PRESS_MS = 500;
export const TAB_LONG_PRESS_CLOSE_MS = 800;
export const TAP_VIBRATE_MS = 10;
export const FLICK_THRESHOLD = 40;
export const QWERTY_FLICK_THRESHOLD = 30;
export const REPEAT_DELAY = 400;
export const REPEAT_INTERVAL = 80;
export const MIN_REPEAT_INTERVAL = 30;
export const REPEAT_ACCELERATION = 8;
export const INFINITE_SCROLL_THRESHOLD_PX = 80;
export const TAB_BAR_FADE_WIDTH_PX = 24;
export const SCROLL_FADE_WIDTH_PX = 24;
export const LAYOUT_FIT_DELAY_MS = 500;
export const DEEPLINK_REFIT_DELAY_MS = 200;
export const POST_WRITE_REFRESH_MS = 300;
// 入力欄にフォーカスがある間に visual viewport がこれ以上高くなったら、OS のキーボードが閉じたとみなす。
export const OS_KEYBOARD_CLOSE_MIN_GROWTH_PX = 100;
export const KEYBOARD_CLOSE_DELAY_MS = 500;
export const KEYBOARD_OPEN_DELAY_MS = 300;
export const ORIENTATION_CHANGE_DELAY_MS = 300;
export const DEBOUNCE_FIT_MS = 100;

export const WS_MSG_RESIZE = 0x00;
export const WS_CLOSE_SESSION_NOT_FOUND = 1008;
export const WS_CLOSE_SESSION_EXITED = 4001;
export const RECONNECT_INITIAL_DELAY = 200;
export const RECONNECT_BACKOFF_MULTIPLIER = 2;
export const RECONNECT_BACKOFF_BASE_MS = 1000;
export const RECONNECT_BACKOFF_MAX = 5000;
export const RECONNECTING_OVERLAY_MIN_ATTEMPTS = 2;
export const DEV_SERVER_POLL_INTERVAL_MS = 10000;
// ServerProcessesView.vue: killのSIGTERM反映確認は既定のDEV_SERVER_POLL_INTERVAL_MS
// より短い間隔にして、スピナー表示を早めに終わらせる。
export const DEV_SERVER_KILL_POLL_INTERVAL_MS = 500;
export const DEV_SERVER_KILL_POLL_TIMEOUT_MS = 5000;
// GitHub（gh CLI経由のPR/Actions一覧）の再取得間隔。ローカルのポートスキャン
// （DEV_SERVER_POLL_INTERVAL_MS）と違い外部APIを叩くため、控えめな間隔にする。
export const GITHUB_POLL_INTERVAL_MS = 30000;
export const MOBILE_BREAKPOINT_PX = 768;
export const INPUT_HISTORY_MAX = 100;
export const GIT_LOG_ENTRIES_PER_PAGE = 30;
export const RECENT_JOBS_MAX = 100;
export const RECENT_JOBS_PAGE_SIZE = 5;
export const SCREEN_EMPTY_PINNED_JOBS_MAX = 10;
export const CIRCLE_KEYPAD_WHEEL_LINES = 80;
export const CIRCLE_KEYPAD_SCROLL_LINES = 20;
// 両方の指を離すつもりでも、Shift の指が少し先に離れることがある。
export const CIRCLE_KEYPAD_SHIFT_RELEASE_GRACE_MS = 150;

export const TOAST_DEFAULT_DURATION_MS = 3000;
export const BLOB_URL_REVOKE_DELAY_MS = 60000;
export const PILL_PEEK_DURATION_MS = 4000;
// サイドバーが閉じている間に動いたワークスペースのアイコンを、ハンバーガーのアイコンと入れ替えて出す時間
export const SIDEBAR_ACTIVITY_ICON_DURATION_MS = 3000;
// pull/push の結果（コミット件名の一覧）を含むpeekは読む時間を長めに取る
export const PILL_PEEK_REMOTE_DURATION_MS = 6000;
// push/pull結果peekに添えるコミット件名の最大件数（残りは「… and N more」にまとめる）
export const PILL_PEEK_SUBJECT_MAX = 1;
// 再接続直後に再送される GitHub 新着を1回のpeekにまとめるための待ち時間
export const GITHUB_ACTIVITY_BATCH_MS = 200;
export const UNTRACKED_CONTENT_FETCH_CONCURRENCY = 4;
export const UPLOAD_FAILURE_TOAST_MAX = 3;
export const LARGE_UPLOAD_WARN_BYTES = 1024 * 1024;
// サーバの MAX_UPLOAD_SIZE（server/src/util.rs）と同値
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
// pull/push の結果peekを出した直後は、ahead/behindが0に落ちたことの検出による
// 同じ内容の「N Pushed/Pulled」peekを重ねて出さない
export const PILL_PEEK_REMOTE_DEDUP_MS = 5000;
// ピル行の実測幅からピル群の上限幅を出す時に差し引く固定分。
// サイドバー行: 閉じるボタン＋余白（SessionSidebarRow.vue）。
export const SIDEBAR_PILL_ROW_RESERVED_PX = 40;
// ターミナルペイン: 閉じるボタン・ワークスペースピル本体・余白（TerminalPane.vue）。
export const PANE_PILL_TRAILING_RESERVED_PX = 80;
// 幅制限を実質かけない場合に渡す上限値（Pendingワークスペース行など）。
export const PILL_MAX_WIDTH_UNLIMITED_PX = 9999;
// マーキーが末尾まで流れ終えてから、peekピル自体が消えるまでの静止時間
// （マーキー再生時間を表示時間ぴったりにすると流れ終わった瞬間に消えて読み切れないため）。
export const PILL_MARQUEE_END_HOLD_MS = 800;
export const URL_COPIED_RESET_MS = 1500;
export const EDITOR_CONFIG_DEBOUNCE_MS = 500;
export const NOTIFY_GRACE_DEBOUNCE_MS = 500;
export const DIRECTORY_SUGGEST_DEBOUNCE_MS = 150;
export const LAYOUT_SAVE_DEBOUNCE_MS = 800;
// 短時間に連続する復帰トリガー（visibilitychange / focus / online）を1回にまとめる窓
export const SESSION_RESUME_COALESCE_MS = 100;
export const TOOLTIP_HIDE_DELAY_MS = 100;
// 1回の POST_WRITE_REFRESH_MS 窓内でこの回数以上 write が来たら「大量出力」と
// みなして書き込み静止後に全画面 refresh する（描画残り対策）
export const TERMINAL_BULK_WRITE_REFRESH_THRESHOLD = 50;
export const FRAME_FIT_DEBOUNCE_MS = 250;
export const FIT_WRITE_QUIET_MS = 120;
export const FIT_MAX_WAIT_MS = 1000;
export const ACTIVE_FIT_DELAY_MS = 50;
export const DOUBLE_TAP_ZOOM_PREVENT_MS = 300;
export const SESSION_SYNC_INTERVAL_MS = 3000;
export const BARE_TERMINAL_CWD_POLL_INTERVAL_MS = 3000;
export const PAIRING_STATUS_POLL_MS = 2000;
export const PAIRING_COUNTDOWN_TICK_MS = 1000;
export const PAIRING_SUCCESS_CLOSE_DELAY_MS = 1200;
// syncSessionsFromServer が起動直後のタブをサーバ未認識として誤って除去しないための猶予期間。
// SESSION_SYNC_INTERVAL_MS より長く取り、ポーリングが1周する間は除去対象にしない。
export const NEW_TAB_SYNC_GRACE_MS = 6000;
export const CONNECTIVITY_PING_INTERVAL_MS = 2000;
export const CONNECTIVITY_PING_TIMEOUT_MS = 5000;
export const CONNECTIVITY_OFFLINE_THRESHOLD = 3;
// WS が open でも受信フレーム（keepalive 含む）がこの時間途絶したら半開き接続とみなす。
// サーバの idle keepalive 間隔（WS_PING_INTERVAL_SEC=15s）の約1.3倍＋余裕。
export const WS_STALE_THRESHOLD_MS = 20000;

export const LS_KEY_RECENT_JOBS = "any_console_recent_jobs";
export const LS_KEY_INPUT_HISTORY = "any_console_input_history";
export const LS_KEY_TERMINAL_SETTINGS = "any_console_terminal_settings";
export const LS_KEY_ACTIVE_SESSION = "any_console_active_session";
export const LS_KEY_LOCALE = "any_console_locale";
export const DEFAULT_LOCALE = "en";
export const LS_KEY_DEBUG_MODE = "any_console_debug_mode";
export const LS_KEY_DEBUG_LEVELS = "any_console_debug_levels";
export const LS_KEY_SESSION_SIDEBAR_OPEN = "any_console_session_sidebar_open";
export const LS_KEY_COLLAPSED_WORKSPACE_GROUPS = "any_console_collapsed_workspace_groups";
export const LS_KEY_LAYOUT_PREFS = "any_console_layout_prefs";
export const LS_KEY_ACTIVE_WORKSPACE_EXPIRES_AT = "any_console_active_workspace_expires_at";
export const LS_KEY_NOTIF_PREFS = "notifPrefs";
export const LS_KEY_TAB_BAR_SCROLL = "any_console_tab_bar_scroll";

// フレーズ検出→プッシュ通知の猶予秒数のサーバ契約値
// （server/src/settings.rs の PHRASE_NOTIFY_GRACE_SEC_MAX /
// PHRASE_NOTIFY_IDLE_GRACE_SEC と一致させる）
export const PHRASE_NOTIFY_GRACE_SEC_MAX = 600;
export const PHRASE_NOTIFY_GRACE_SEC_DEFAULT = 20;
export const DEBUG_LEVELS = ["log", "info", "warn", "error"];
export const LS_PREFIX_API_CACHE = "api_cache_";
export const LS_PREFIX_WS_META = "ws_meta_";

// ジョブ実行確認ダイアログに出すコマンドプレビューの最大文字数（format.ts の
// jobCommandPreview が使用）。
export const JOB_COMMAND_PREVIEW_MAX = 300;


export const TERMINAL_JOB_KEY = "terminal";

export const GIT_DIFF_STATUS_CLASSES = Object.freeze({
  M: "diff-status-mod",
  R: "diff-status-mod",
  A: "diff-status-add",
  U: "diff-status-untracked",
  D: "diff-status-del",
});

// 変更件数のサマリ（Changes のバー・ピークピル）で件数を出すステータスと、その並び順
export const DIFF_STATUS_SUMMARY_LABELS = Object.freeze(["M", "A", "D", "U"]);

// 画像ビューアの拡大率の範囲（1 = 横幅フィット）とタップで拡大した時の倍率
export const IMAGE_ZOOM_MIN = 0.5;
export const IMAGE_ZOOM_MAX = 6;
export const CSV_TABLE_MAX_ROWS = 1000;
export const IMAGE_ZOOM_BUTTON_STEP = 0.25;
export const IMAGE_TAP_ZOOM_LEVELS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

// HTTPS 証明書の期限がこの日数を切ったら警告を出す（System info / スタートページ）
export const CERT_EXPIRY_WARN_DAYS = 14;

export const FONT_LOAD_TIMEOUT_MS = 3000;
export const CHUNK_RELOAD_GUARD_MS = 10000;
export const BUILD_UPDATE_RELOAD_GUARD_MS = 10000;
export const LONG_PRESS_URL_MS = 400;
export const SAFARI_HANDOFF_FALLBACK_MS = 1500;
export const TAP_MAX_DELTA_PX = 10;
export const STASH_CACHE_TTL_MS = 5 * 60 * 1000;
export const ERROR_DEDUP_WINDOW_MS = 5000;
export const TOAST_SWIPE_DISMISS_PX = 40;
export const TOAST_TAP_MAX_DELTA_PX = 5;
export const TOAST_TOP_GAP_PX = 8;
export const ICON_GRID_MAX_DISPLAY = 200;

export const SESSION_SIDEBAR_DEFAULT_WIDTH_PX = 320;
export const SESSION_SIDEBAR_MIN_WIDTH_PX = 240;
export const SESSION_SIDEBAR_MAX_WIDTH_PX = 640;
export const SESSION_SIDEBAR_MAX_VIEWPORT_RATIO = 0.5;
export const SESSION_SIDEBAR_RESIZE_STEP_PX = 16;
export const LS_KEY_SESSION_SIDEBAR_WIDTH = "any_console_session_sidebar_width";

// BaseDialog の重なり順。通常 / 他の UI より前面に出す確認・入力系 / ターミナルの URL・パス操作（全 UI の最前面）
export const DIALOG_Z_INDEX = 200;
export const DIALOG_Z_INDEX_RAISED = 210;
export const DIALOG_Z_INDEX_TOP = 1000;
// 最前面のダイアログから開く入力ダイアログ用。
export const DIALOG_Z_INDEX_PROMPT = 1010;

