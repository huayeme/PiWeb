export const PiCoreRules = Object.freeze({
  appearance:Object.freeze({modes:Object.freeze(['light','dark','system']),defaultTheme:'system',themeKey:'pi-theme',styleKey:'pi-style',defaultStyle:'bubble',bareStyle:'bare',endpoint:'/api/appearance'}),
  notice:Object.freeze({durationMs:2200,durations:Object.freeze({notice:2200,success:2200,warning:3500,error:4500})}),
  diagnostics:Object.freeze({events:Object.freeze(['sse-open','sse-error','reload-request','snapshot-read','render-start','render-end','render-skipped','reload-error']),batchLimit:30}),
});
