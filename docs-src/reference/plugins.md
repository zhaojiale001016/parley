# 类型插件开发

类型插件决定房间能承载什么产物。实现四个钩子，一个 `.mjs` 文件，放入 `~/.parley/plugins/` 即完成扩展——无需重启之外的任何注册步骤（`parley plugin install <file>` 就是拷贝的便利封装）。

## 插件接口

```js
export default {
  type: "my-type",           // 产物类型标识，唯一

  // 入档前校验。抛错或返回错误串即拒绝（HTTP 422）
  validate(content) { /* ... */ },

  // 语义 diff。返回 { breaking: [...], compatible: [...] }
  // breaking 非空 + strict 房间 = 触发门禁
  diff(oldContent, newContent) { /* ... */ },

  // 消费者快速判断用的单行摘要
  summarize(content) { /* ... */ },

  // 控制台渲染（可选）：HTML 字符串或纯文本
  render(content) { /* ... */ },
};
```

content 始终是字符串（产物以版本化字符串存储）——解析是你的事。

## 关键设计：diff 的破坏性判定权在插件

内核不知道什么是「破坏性变更」——这是领域语义，只有插件有能力判定。openapi 插件委托 oasdiff；你的插件可以用任何标准：protobuf 的字段编号兼容性、json-schema 的校验收紧方向、乃至「任何变更都破坏」的保守策略。门禁语义因此随类型系统自然扩展，内核零改动。

## 故障隔离

加载时崩溃、接口不合规的插件被跳过并在启动日志中报告——坏插件不影响 hub 启动与其他插件。这是有意设计：插件是用户代码，内核不为插件的健壮性买单，但也不被它拖垮。

## 参考实现

仓库内置三个内置类型的实现（`src/plugins/artifacts/`），以及一个零依赖的 graphql-schema 示例插件（[examples/plugins/graphql-schema.mjs](https://github.com/zhaojiale001016/parley/blob/main/examples/plugins/graphql-schema.mjs)，随 npm 包分发）——约百行，是写自己插件的最佳起点。

## 内置类型的外部依赖

openapi 类型的语义 diff 依赖 [oasdiff](https://github.com/oasdiff/oasdiff) 二进制（PATH 中自动发现）。缺失时降级为粗粒度检测（结构对比而非语义分析）——功能完整，精度下降，`parley doctor` 会提示。
