import { HomeLayout as DefaultHomeLayout } from '@rspress/core/theme-original';
import type { ComponentProps } from 'react';

export * from '@rspress/core/theme-original';

const templates = [
  {
    id: 'workbench',
    title: '工作台',
    description: '完整的对话工作区，让提问、任务和历史会话集中在一处。',
    alt: '工作台模板：完整对话区、输入框和右侧会话列表',
  },
  {
    id: 'assistant',
    title: '悬浮助手',
    description: '从页面角落展开，随时提问，继续手边的工作。',
    alt: '悬浮助手模板：在业务页面上展开的悬浮聊天窗口',
  },
  {
    id: 'embedded',
    title: '嵌入式',
    description: '融入页面中的固定区域，与文档、表单或业务内容并排。',
    alt: '嵌入式模板：文档编辑区与右侧助理并排展示',
  },
];

const quickRoutes = [
  {
    badge: '01 · 快速上手',
    title: '5 分钟跑通第一个助理',
    description: '安装 Creator、初始化模板、挂载到现有页面，并完成首次对话与界面微调。',
    href: '/start/',
    cta: '进入快速上手 →',
  },
  {
    badge: '02 · 插件库',
    title: '浏览 49 个官方插件',
    description: '查看各插件效果、默认启用清单、常用属性，以及启用、替换或自研插件的方法。',
    href: '/plugins/',
    cta: '打开插件库 →',
  },
  {
    badge: '03 · API 参考',
    title: '按组件与 Hook 一页直达',
    description: '精准查阅 <Agent />、useAgent、useConversation、useComposer 等签名与实战代码。',
    href: '/reference/',
    cta: '查阅 API 参考 →',
  },
  {
    badge: '04 · AG-UI 协议',
    title: '前后端 SSE 事件与审批协议',
    description: '对齐 RunAgentInput 请求体、流式工具输出、审批中断恢复与多模态卡片事件。',
    href: '/protocol/',
    cta: '查看协议中心 →',
  },
];

export function HomeLayout(props: ComponentProps<typeof DefaultHomeLayout>) {
  return (
    <DefaultHomeLayout
      {...props}
      beforeFeatures={
        <>
          {props.beforeFeatures}
          <section className="home-templates" aria-labelledby="home-templates-title">
            <div className="home-templates__heading">
              <h2 id="home-templates-title">选择一种形态，打造你的 AI 助理</h2>
              <p>从工作台、悬浮助手或嵌入式模板开始，用 Creator 调整布局、样式和功能。</p>
            </div>
            <div className="home-templates__grid">
              {templates.map(template => (
                <figure className="home-templates__card" key={template.id}>
                  <img src={`/images/agent-ui/layout-${template.id}-hd.png`} alt={template.alt} width={2824} height={1672} />
                  <figcaption>
                    <h3>{template.title}</h3>
                    <p>{template.description}</p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
          <section className="home-routes" aria-labelledby="home-routes-title">
            <div className="home-routes__heading">
              <h2 id="home-routes-title">按你的目标快速进入</h2>
              <p>无论你是第一次接入、用 Creator 对话调界面，还是手动对接业务与替换组件，直接选对应入口。</p>
            </div>
            <div className="home-routes__grid">
              {quickRoutes.map(item => (
                <a className="home-routes__card" key={item.href} href={item.href}>
                  <span className="home-routes__badge">{item.badge}</span>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                  <span className="home-routes__cta">{item.cta}</span>
                </a>
              ))}
            </div>
          </section>
        </>
      }
    />
  );
}
