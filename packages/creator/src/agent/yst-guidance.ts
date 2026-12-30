/** Scope integration guidance to the current request. Tool visibility never grants write access. */
export function ystLoginGuidance(selected: boolean, readOnly: boolean, tool: "connect_yst_login" | "creator_connect_yst_login") {
  if (!selected || readOnly) return "";
  return [
    "一事通登录仅支持独立应用，浮窗或嵌入沿用宿主登录。咨询只回答问题，选择工具不代表授权。",
    `明确要求接入时先用 ${tool}（preview=true）核对入口、已有服务和差异，无需通读认证文档。只调查预览指出的冲突，保留定制，禁止绕过保护。`,
    "已有账号入口保留。用户未说明且可以添加时，用已有问答询问侧栏账号和退出入口（推荐添加）。明确选择后用 account=true 或 false 预览。",
    "用相同选项和 preview=false 发起宿主确认，等待结果。不要再装 auth-gate 或重复添加 auth-account。",
    "成功后简短提示后端启用认证、回调、/api/auth 及业务鉴权，不改后端或生成文档。",
  ].join("");
}
