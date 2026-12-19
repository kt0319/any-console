// 基準のカタログ。キーの型の元になるため、ここへ足してから ja.ts へ同じキーを足す。
// サーバのエラーコードに対応するキーは `error.<code>`（utils/api-error.ts が参照する）。
const en = {
  "error.workspace.directoryNotFound": "Directory does not exist: {path}",
  "error.workspace.nameTaken": "'{name}' is already registered",
  "error.workspace.pathRequired": "Path is required",
} satisfies Record<string, string>;

export default en;
