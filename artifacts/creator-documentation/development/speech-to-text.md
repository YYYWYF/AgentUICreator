# 语音转写服务

给现有[语音按钮](/plugins/dictation-action.md)配置 `dictation.websocketUrl`，即可连接使用 `Start / Stop` 协议的流式 ASR 服务。识别文字实时写入草稿，停止听写后仍需用户点击发送，才会提交 Agent 对话请求。

## 配置连接

```tsx
import { Agent } from './agent-ui';

export function AssistantPage() {
  return (
    <Agent
      endpoint="/api/agent"
      dictation={{ websocketUrl: 'wss://your-host/api/ws/asr' }}
      onError={error => console.error('AGENT_UI_SERVICE_ERROR', error)}
    />
  );
}
```

地址由业务提供，后端路由为 `${prefix}/ws/asr`。没有前缀时使用 `/ws/asr`；前缀为 `/api` 时使用 `/api/ws/asr`。HTTPS 页面使用 `wss://`。

也可把配置写在生成项目的 `src/agent-ui/application/conversation-services.ts` 中，保留文件已有的其他配置：

```ts
export const conversationServices = {
  dictation: { websocketUrl: 'wss://your-host/api/ws/asr' },
};
```

浏览器需要安全上下文（HTTPS 或 localhost）、麦克风权限，以及 Web Audio / AudioWorklet 支持。使用内容安全策略（CSP）的站点还需允许 ASR 的 `connect-src`，以及通过 `blob:` 加载 AudioWorklet 模块。

上游 `apikey` 由后端保管和注入，前端不发送。浏览器原生 WebSocket 不支持自定义 HTTP 请求头；此配置不提供 `headers` / `credentials`，也不继承 `Agent.request` 的鉴权配置。登录态应由业务 WebSocket 网关校验，例如使用浏览器按站点规则携带的 Cookie。

## 入参

| 参数                       | 类型                         | 必填 / 默认     | 作用                                          |
| ------------------------ | -------------------------- | ----------- | ------------------------------------------- |
| `dictation.websocketUrl` | `string`                   | 启用时必填，无默认地址 | ASR WebSocket 地址，如 `wss://your-host/ws/asr` |
| `dictation`              | `DictationConfig \| false` | 可省略，默认不启用   | 传入地址配置启用内置听写；`false` 或省略则不启用                |
| `onError`                | `(error: Error) => void`   | 可选          | 复用 Agent 已有的错误回调，接收语音错误                     |

`DictationConfig` 只有 `websocketUrl` 一个字段。采样率、声道、PCM 格式和帧大小遵循协议固定值；`Start.filename` 自动生成，`convert` 固定为 `false`，无需业务配置。

## 发送和接收规则

1. 建立 WebSocket 后，第一条为文本 JSON：`{ "action": "Start", "filename": "随机标识", "convert": false }`。不发送 `apikey`、`reqId`、`send_time` 或 `convert_args`。
2. 收到 `TranscribeStarted` 后，开始发送二进制音频。格式为 16kHz、单声道、signed Int16 little-endian 裸 PCM，无 WAV 文件头。按实际 `AudioContext.sampleRate` 重采样，每帧 3200 字节，约每 100ms 发送一帧。
3. `ResultUpdated` 根据 `sentence_index` 覆盖当前句；`EndOfSentence` 锁定该句。多句按编号排列、以换行分隔，重复的中间结果不会堆叠。
4. 点击停止后，结束采集、补齐最后不足一帧的音频并发完队列，再发送 `{ "action": "Stop" }`。前端继续接收尾句和 `TranscribeCompleted`，让后端正常关闭连接。

等待连接及开始确认各有 15 秒超时；Stop 后等待完成最多 10 秒。网络阻塞导致音频明显积压时结束本次录入并报告错误，避免持续堆积延迟。

## 错误和联调

`TaskFailed.payload.status_code` 会通过 `onError` 报告，对应本地化提示：

| 状态码 | 含义            |
| --- | ------------- |
| 400 | 服务拒绝 Start 请求 |
| 503 | 服务不可用或后端配置缺失  |
| 504 | 长时间无音频，需重新开始  |
| 507 | 服务繁忙或并发超限     |
| 509 | 后端上游鉴权失败      |

错误的 `cause` 保留原始 `TaskFailed` 报文，便于业务排查。没有收到 `TranscribeCompleted` 就断连时，会报告连接未完成；即使关闭码是 1000，也不会当作成功。

联调时先确认后端路由已挂载、上游地址和密钥已配置。浏览器开发者工具的 WebSocket 消息中应依次看到 Start、确认后的 3200 字节二进制帧、Stop，以及最后的识别结果和完成事件。前端协议测试通过不代表真实 ASR 服务或凭据已验证。

内置接入仅使用上述 WebSocket 协议，不保留浏览器自带识别、录完 HTTP 上传和 `dataSource.transcribe()`。需要自定义交互或业务行为时，修改项目的语音输入插件；不提供独立的听写适配器配置入口。
