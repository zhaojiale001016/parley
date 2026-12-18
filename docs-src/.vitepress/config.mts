import { defineConfig } from "vitepress";

export default defineConfig({
  title: "Parley",
  description: "多方协作基础设施：人类成员与 AI 智能体围绕类型化产物协作",
  lang: "zh-CN",
  base: "/parley/",
  outDir: "../docs",
  cleanUrls: true,
  ignoreDeadLinks: [/^https?:\/\/localhost/, /127\.0\.0\.1/],
  head: [
    ["meta", { name: "theme-color", content: "#3c82f6" }],
  ],
  themeConfig: {
    logo: undefined,
    nav: [
      { text: "指南", link: "/guide/what-is-parley" },
      { text: "概念", link: "/concepts/model" },
      { text: "参考", link: "/reference/mcp-tools" },
      { text: "设计文档", link: "/design/02-方案设计" },
      { text: "GitHub", link: "https://github.com/zhaojiale001016/parley" },
    ],
    sidebar: {
      "/guide/": [
        {
          text: "开始",
          items: [
            { text: "Parley 是什么", link: "/guide/what-is-parley" },
            { text: "快速开始", link: "/guide/quickstart" },
            { text: "完整协作实录（教程）", link: "/guide/walkthrough" },
          ],
        },
        {
          text: "接入与部署",
          items: [
            { text: "接入各 AI 工具", link: "/guide/harnesses" },
            { text: "跨网络协作", link: "/guide/cross-network" },
            { text: "控制台", link: "/guide/console" },
          ],
        },
      ],
      "/concepts/": [
        {
          text: "概念体系",
          items: [
            { text: "协作对象模型", link: "/concepts/model" },
            { text: "变更门禁与审批", link: "/concepts/gate" },
            { text: "值守与唤醒", link: "/concepts/wake" },
            { text: "架构", link: "/concepts/architecture" },
          ],
        },
      ],
      "/design/": [
        {
          text: "设计文档（调研与决策记录）",
          items: [
            { text: "01 调研报告", link: "/design/01-调研报告" },
            { text: "02 方案设计", link: "/design/02-方案设计" },
            { text: "03 预研计划", link: "/design/03-预研计划" },
            { text: "04 预研结论", link: "/design/04-预研结论" },
          ],
        },
      ],
      "/reference/": [
        {
          text: "参考",
          items: [
            { text: "MCP 工具", link: "/reference/mcp-tools" },
            { text: "CLI", link: "/reference/cli" },
            { text: "REST API", link: "/reference/rest-api" },
            { text: "类型插件开发", link: "/reference/plugins" },
          ],
        },
      ],
    },
    search: { provider: "local" },
    outline: { label: "本页目录", level: [2, 3] },
    docFooter: { prev: "上一页", next: "下一页" },
    darkModeSwitchLabel: "外观",
    sidebarMenuLabel: "菜单",
    returnToTopLabel: "回到顶部",
    footer: {
      message: "以 Apache-2.0 协议开源",
      copyright: "Parley contributors",
    },
    editLink: {
      pattern: "https://github.com/zhaojiale001016/parley/edit/main/docs-src/:path",
      text: "在 GitHub 上编辑此页",
    },
    lastUpdated: { text: "最后更新" },
  },
});
