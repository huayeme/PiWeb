// 两个入口共用的静态图文问答示例。
const templates = document.createElement('template');
templates.innerHTML = `<template id="layoutPrompt">
    <div class="pv-col pv-msg-context">
      <div class="ui-alert-bar">
        <div class="ui-alert-bar-text t-caption"><span>插画放在左侧，登录表单放在右侧。</span></div>
      </div>
      <div class="ui-attachments" role="group" aria-label="提问附件">
        <div class="ui-attachment">
          <div class="ui-attachment-thumb"><img alt="远山与落日" /></div>
          <div class="ui-attachment-info">
            <span class="ui-attachment-name t-body">远山.svg</span>
            <span class="t-caption">800 × 500</span>
          </div>
        </div>
        <div class="ui-attachment">
          <div class="ui-attachment-info">
            <span class="ui-attachment-name t-body">login.css</span>
            <span class="t-caption">2.4 KB</span>
          </div>
        </div>
      </div>
    </div>
  </template>

  <template id="layoutReply">
    <p class="t-body">固定右侧表单的宽度，让左侧插画随窗口缩放。</p>
    <table class="ui-table" aria-label="登录页两栏布局">
      <thead>
        <tr><th>区域</th><th>宽度</th><th>对齐方式</th></tr>
      </thead>
      <tbody>
        <tr><td>左侧插画</td><td>剩余空间</td><td>等比填充，居中裁切</td></tr>
        <tr><td>右侧表单</td><td>400px</td><td>水平、垂直居中</td></tr>
      </tbody>
    </table>
    <div class="pv-code"><pre>.login {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 400px;
}</pre></div>
  </template>`;
export const layoutPrompt = templates.content.querySelector('#layoutPrompt').content.firstElementChild;
export const layoutReplyTemplate = templates.content.querySelector('#layoutReply');
