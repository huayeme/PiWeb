import {
  closeMenu,
  createActionBar,
  createButton,
  createEmptyState,
  createField,
  createFormSection,
  createIconButton,
  createNavigationModal,
  createPasswordInput,
  createSearchInput,
  createSegmented,
  createSelect,
  createSettingRow,
  createSwitch,
  createSwitchRow,
  el,
  iconEl,
  openConfirmDialog,
  setFormActions,
  showToast,
  trapModalTab,
} from '../../components/index.js';
import { openPromptPage } from './prompts.js';
import { keyLabels, createProviders } from '../data/providers.js';
import { searchableSettings, archiveEntry, systemPromptEntry } from './settings-index.js';
import { copyText } from './clipboard.js';

const root = document.documentElement;
let settingsThemeOpt = null;
let themeMode = 'system';
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme(next) {
  themeMode = next;
  const resolved = next === 'system' ? (systemDark.matches ? 'dark' : 'light') : next;
  root.dataset.theme = resolved;
  settingsThemeOpt?.setValue(next);
}

systemDark.addEventListener('change', () => {
  if (themeMode === 'system') applyTheme('system');
});

export function createSettings({
  app, mobile, frame, chatBody, workspaces, model, profileState, appearance,
  syncProfile, syncAppearance, confirmDiscardChanges, confirmLogout, renderPrivacy, showHistory,
}) {
  let returnToChat = false;
  function revealSetting({ section, title }) {
    const pane = settingsModal.root.querySelector('.ui-modal-subpage:not([hidden]) .ui-modal-subpage-body')
      || settingsModal.root.querySelector('.ui-settings-content');
    const heading = [...pane.querySelectorAll('.ui-section-title')].find(el => el.textContent === (section || title));
    const group = heading?.closest('.ui-section');
    const labels = (group || pane).querySelectorAll('.ui-row-label, .ui-btn-label');
    const match = [...labels].find(el => el.textContent === title);
    const target = match?.closest('.ui-row') || match || heading;
    target?.scrollIntoView({ block: 'center', container: 'nearest' });
  }

  const stage = el('div', 'ui-backdrop');
  let settingsTrigger, stopTracking;
  if (mobile) stage.classList.add('pv-mobile-settings');

  function closeSettings() {
    document.body.removeEventListener('keydown', onSettingsKey);
    stage.remove();
    stopTracking?.(returnToChat);
    returnToChat = false;
    app.inert = false;
    if (settingsTrigger?.isConnected) settingsTrigger.focus({ preventScroll: true });
  }

  function onSettingsKey(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Tab') {
      const modal = settingsModal.root;
      if (!stage.contains(event.target) && event.target !== document.body && !event.target.closest('.ui-menu')) return;
      closeMenu({ restoreFocus: true });
      trapModalTab(event, modal);
      return;
    }
    if (event.key !== 'Escape') return;
    // 菜单、确认框和归档选择模式先处理自己的 Escape。
    if (document.querySelector('.ui-menu') || (event.target !== document.body && !stage.contains(event.target))) return;
    event.preventDefault();
    event.stopPropagation(); // 同一次 Escape 不能继续关闭刚弹出的放弃更改确认框。
    settingsModal.escape();
  }

  const API_PROTOCOLS = [
    { value: 'openai-completions', label: 'OpenAI Chat Completions' },
    { value: 'openai-responses', label: 'OpenAI Responses' },
    { value: 'anthropic-messages', label: 'Anthropic Messages' },
    { value: 'google-generative-ai', label: 'Google Gemini' },
    { value: 'mistral-conversations', label: 'Mistral Conversations' },
    { value: 'azure-openai-responses', label: 'Azure OpenAI Responses' },
    { value: 'bedrock-converse-stream', label: 'Amazon Bedrock Converse' },
    { value: 'google-vertex', label: 'Google Vertex AI' },
  ];

  function formatContextWindow(tokens) {
    const n = Number(tokens);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1000000) return `${Number((n / 1000000).toFixed(1))}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}K`;
    return String(n);
  }

  function modelRowOptions(m) {
    const ctx = formatContextWindow(m.contextWindow);
    const list = [];
    if (ctx) list.push(ctx);
    list.push('文本');
    if (m.image) list.push('图片');
    if (m.thinking) list.push('思考');
    return {
      description: m.name && m.name !== m.id ? m.id : '',
      badges: list,
      badgesBelow: !!mobile,
    };
  }

  const providersState = createProviders();
  const THINKING_LEVEL_OPTIONS = [
    { value: 'auto', label: '跟随模型默认' },
    { value: 'off', label: '关闭' },
    { value: 'minimal', label: '极低' },
    { value: 'low', label: '低' },
    { value: 'medium', label: '中' },
    { value: 'high', label: '高' },
    { value: 'xhigh', label: '超高' },
    { value: 'max', label: '最高' },
  ];

  const defaultModelState = {
    provider: '',
    model: '',
    thinking: 'auto',
  };

  const enabledModels = provider => provider.models.filter(model => model.enabled);

  // 输入区和设置页共用同一份可用模型列表，不重绘正在输入的内容。
  const modelGroups = () => providersState.filter(p => p.connected).map(p => ({
    label: p.name,
    items: enabledModels(p).map(m => ({
      value: p.id + '/' + m.id,
      label: m.name || m.id,
    })),
  })).filter(group => group.items.length);
  const syncModel = () => {
    const models = modelGroups().flatMap(group => group.items);
    const preferred = defaultModelState.provider + '/' + defaultModelState.model;
    const current = models.find(m => m.value === model.selected) ||
      models.find(m => m.value === preferred) || models[0];
    model.selected = current?.value;
    const label = frame.querySelector('.ui-model-btn > span');
    if (label) label.textContent = current?.label || '配置模型';
  };

  const systemPrompt = { enabled: true, body: '回答简洁准确，先给出结论，再说明依据。' };
  const compactionState = {
    enabled: true,
    reserveTokens: 16384,
    keepRecentTokens: 20000,
  };

  const advancedDefaults = () => ({
    budgets: { minimal: 1024, low: 2048, medium: 8192, high: 16384 },
    transport: 'auto',
    cacheWarming: 'off',
    retryEnabled: true,
    maxRetries: 3,
    baseDelayMs: 1000,
    httpIdleTimeoutMs: 120000,
  });
  const advancedState = advancedDefaults();
  let rootDirty;
  let loginDuration = '30';

  const settingsModal = createNavigationModal({
    title: '系统设置',
    active: 'general',
    searchable: true,
    searchPlaceholder: mobile ? '搜索设置' : '搜索',
    categories: [
      { id: 'general', label: '账户与常规', icon: 'sliders', renderProfile(button) {
        const avatar = el('span', 'pv-avatar');
        syncProfile(avatar);
        avatar.ariaHidden = 'true';
        const text = el('span', 'pv-profile-text');
        text.append(el('span', 't-heading', profileState.displayName), el('span', 't-caption', this.label));
        button.append(avatar, text);
      } },
      { id: 'appearance', label: '外观', icon: 'palette', dividerBefore: true },
      { id: 'models', label: '模型与服务商', icon: 'cpu' },
      { id: 'workspace', label: '工作区', icon: 'folder' },
      { id: 'privacy', label: '数据与隐私', icon: 'database' },
      { id: 'security', label: '安全与登录', icon: 'shield' },
      { id: 'advanced', label: '高级', icon: 'wrench', dividerBefore: true },
    ].map(category => {
      const entries = searchableSettings.filter(item => item.catId === category.id);
      return {
        ...category,
        matches: query => entries.some(item => item.title.toLowerCase().includes(query)),
        onSearch(query) {
          const hit = entries.find(item => item.title.toLowerCase() === query)
            || entries.find(item => item.title.toLowerCase().includes(query));
          if (hit) revealSetting(hit);
        },
      };
    }),
    isDirty: () => rootDirty?.(),
    confirmDiscard: confirmDiscardChanges,
    onClose: closeSettings,
    renderContent(content, catId) {
      rootDirty = null;
      settingsThemeOpt = null;

      if (catId === 'general') {
        const s1 = createFormSection('个人资料');
        const avatarEl = el('span', 'pv-avatar');
        syncProfile(avatarEl);
        const pickAvatarBtn = createButton('更换', {
          onClick() {
            profileState.customAvatar = true;
            settingsModal.refresh();
          },
        });
        const clearAvatarBtn = profileState.customAvatar
          ? createButton('清除', {
              variant: 'destructive',
              onClick: () => openConfirmDialog({
                title: '清除头像？', description: '将改用显示名称的首字作为头像。', confirmLabel: '清除头像',
                onConfirm() {
                  profileState.customAvatar = false;
                  settingsModal.refresh();
                },
              }),
            })
          : null;
        const avatarControls = [avatarEl, pickAvatarBtn, clearAvatarBtn].filter(Boolean);

        const nameInput = el('input', 'ui-input');
        nameInput.classList.add('pv-profile-name');
        nameInput.value = profileState.displayName;
        nameInput.onchange = () => {
          profileState.displayName = nameInput.value.trim() || 'Huaye';
          nameInput.value = profileState.displayName;
          syncProfile(avatarEl);
          showToast('显示名称已保存', 'success');
        };

        s1.append(
          createSettingRow('头像', avatarControls),
          createSettingRow('显示名称', nameInput),
        );
        content.append(s1);
      } else if (catId === 'appearance') {
        const s = createFormSection('界面与阅读');
        settingsThemeOpt = createSegmented({
          value: themeMode,
          options: [
            { value: 'system', label: '跟随系统' },
            { value: 'light', label: '浅色' },
            { value: 'dark', label: '深色' },
          ],
          onChange(v) {
            applyTheme(v);
          },
        });
        const greetRow = createSwitchRow('在首页显示个人问候语', {
          checked: appearance.greet,
          onChange(v) { appearance.greet = v; syncAppearance(); },
        });
        const thinkRow = createSwitchRow('显示思考过程', {
          checked: appearance.thinking,
          onChange(v) { appearance.thinking = v; syncAppearance(); },
        });
        const toolOpt = createSegmented({
          value: appearance.tools,
          options: [
            { value: 'expanded', label: '默认展开' },
            { value: 'collapsed', label: '默认折叠' },
          ],
          onChange(v) {
            appearance.tools = v;
            for (const panel of chatBody.querySelectorAll('details:not([data-thinking])')) panel.open = v === 'expanded';
          },
        });
        s.append(
          createSettingRow('主题模式', settingsThemeOpt.root),
          greetRow.root,
          thinkRow.root,
          createSettingRow('工具执行详情', toolOpt.root),
        );
        content.append(s);
      } else if (catId === 'models') {
        renderModelsPane(content);
      } else if (catId === 'workspace') {
        workspaces.render(content, settingsModal);
      } else if (catId === 'privacy') {
        renderPrivacy(content);
      } else if (catId === 'security') {
        const login = createFormSection('登录会话');
        const password = createFormSection('修改密码');
        const duration = createSelect({
          value: loginDuration,
          options: [
            { value: '7', label: '7 天' },
            { value: '30', label: '30 天' },
            { value: '90', label: '90 天' },
            { value: 'forever', label: '永久' },
          ],
          onChange(v) {
            loginDuration = v;
          },
        });
        const oldPw = createPasswordInput({ placeholder: '输入当前密码' });
        const oldPwField = createField(oldPw.root);
        const newPw = createPasswordInput({ placeholder: '输入新密码（至少 8 位）' });
        const newPwField = createField(newPw.root);
        const confirmPw = createPasswordInput({ placeholder: '再次输入新密码' });
        const confirmField = createField(confirmPw.root);
        rootDirty = () => [oldPw, newPw, confirmPw].some(pw => pw.input.value !== '');

        function validateConfirm() {
          const a = newPw.input.value;
          const b = confirmPw.input.value;
          if (b && a !== b) {
            confirmField.setError('两次输入的新密码不一致');
            return false;
          }
          confirmField.setError('');
          return true;
        }
        oldPw.input.oninput = () => oldPwField.setError('');
        newPw.input.oninput = () => {
          newPwField.setError('');
          validateConfirm();
        };
        confirmPw.input.oninput = validateConfirm;

        const logout = createButton('退出站点', { onClick: confirmLogout });
        duration.root.classList.add('pv-login-duration');
        login.append(
          createSettingRow('登录保持时长', duration.root),
          createSettingRow('当前登录', logout),
        );
        password.append(
          createSettingRow('当前密码', oldPwField.root),
          createSettingRow('新密码', newPwField.root),
          createSettingRow('确认新密码', confirmField.root),
        );
        const updatePassword = createButton('更新密码', {
          variant: 'submit', disabled: true,
          onClick() {
            if (!oldPw.input.value.trim()) {
              oldPwField.fail('请输入当前密码');
              return;
            }
            if (newPw.input.value.length < 8) {
              newPwField.fail('新密码长度不能少于 8 位');
              return;
            }
            if (newPw.input.value !== confirmPw.input.value) {
              confirmField.fail('两次输入的新密码不一致');
              return;
            }
            oldPwField.setError('');
            newPwField.setError('');
            confirmField.setError('');
            oldPw.input.value = '';
            newPw.input.value = '';
            confirmPw.input.value = '';
            updatePassword.disabled = true;
            showToast('密码已更新', 'success');
          },
        });
        password.oninput = () => {
          updatePassword.disabled = !oldPw.input.value.trim() || !newPw.input.value || !confirmPw.input.value;
        };
        content.append(login, password);
        if (mobile) setFormActions(content, { submit: updatePassword });
        else password.append(createActionBar({ right: updatePassword }));
      } else if (catId === 'advanced') {
        renderAdvancedPane(content);
      }
    },
  });

  function normalizeHeaders(headers) {
    return headers
      .map(({ key, value }) => ({ key: key.trim(), value: value.trim() }))
      .filter(({ key, value }) => key || value);
  }

  function createHeadersSection(headers) {
    const fields = new Map();
    const onClick = () => appendBlankRow().focus();
    const add = mobile
      ? createIconButton('plus', { label: '添加一行', onClick })
      : createButton('添加一行', { icon: 'plus', onClick });
    const root = createFormSection('自定义请求头', { actions: add });

    function appendBlankRow() {
      const header = { key: '', value: '' };
      headers.push(header);
      return appendRow(header);
    }

    function appendRow(header) {
      const row = el('div', 'ui-kv-row');
      function inputFor(key, label, placeholder) {
        const input = el('input', 'ui-input');
        input.ariaLabel = label;
        input.placeholder = placeholder;
        input.value = header[key];
        const field = createField(input);
        input.oninput = () => {
          header[key] = input.value;
          keyField.setError('');
          valueField.setError('');
        };
        row.append(field.root);
        return { input, setError: field.setError, fail: field.fail };
      }
      const keyField = inputFor('key', '请求头名称', '名称，如 X-Title');
      const valueField = inputFor('value', '请求头值', '值');
      fields.set(header, { key: keyField, value: valueField });
      row.append(createIconButton('trash', {
        label: '移除请求头',
        onClick() {
          headers.splice(headers.indexOf(header), 1);
          fields.delete(header);
          row.remove();
          if (!headers.length) appendBlankRow().focus();
        },
      }));
      root.append(row);
      return keyField.input;
    }

    if (headers.length) headers.forEach(appendRow);
    else appendBlankRow();

    function validate() {
      for (const [header, { key, value }] of fields) {
        const hasKey = Boolean(header.key.trim());
        const hasValue = Boolean(header.value.trim());
        if (hasKey === hasValue) continue;
        const missing = hasKey ? value : key;
        missing.fail(hasKey ? '请输入值' : '请输入名称');
        return false;
      }
      return true;
    }

    return { root, validate };
  }

  function openOAuthFlowSubpage(provider, { onSuccess } = {}) {
    const deviceCode = 'PIWB-4928';
    const authUrl = `https://auth.${provider.id}.example/device`;
    const codeInput = el('input', 'ui-input');
    codeInput.placeholder = '如需手动回调可粘贴授权码';

    settingsModal.pushSubpage({
      title: `${provider.name} 授权`,
      layout: 'single',
      refreshParent: false,
      isDirty: () => Boolean(codeInput.value.trim()),
      render(container, ctx) {
        const sStep = createFormSection('授权步骤');
        const openLinkBtn = createButton('打开授权页', {
          icon: 'externalLink',
          onClick: () => showToast('尚未接入外部授权服务'),
        });
        const copyCodeBtn = createButton('复制验证码', {
          icon: 'copy',
          onClick() {
            void copyText(deviceCode, { button: copyCodeBtn });
          },
        });
        sStep.append(
          createSettingRow('授权链接', openLinkBtn, { description: authUrl }),
          createSettingRow('设备验证码', copyCodeBtn, { description: deviceCode }),
          createSettingRow('回调授权码', codeInput, { fullWidth: true }),
        );

        const cancelBtn = createButton('取消', {
          onClick: () => ctx.back({ force: false }),
        });
        const doneBtn = createButton('完成授权', {
          variant: 'submit',
          onClick() {
            doneBtn.setLoading(true);
            setTimeout(() => {
              if (!doneBtn.isConnected) return;
              doneBtn.setLoading(false);
              onSuccess?.();
            }, 450);
          },
        });

        container.append(sStep);
        setFormActions(container, { secondary: cancelBtn, submit: doneBtn });
      },
    });
  }

  function createModelRefresh(getName, canRefresh) {
    function sync() {
      button.disabled = !canRefresh() || button.dataset.loading === 'true';
    }
    const button = createButton('刷新模型', {
      icon: 'refresh',
      onClick() {
        button.setLoading(true);
        setTimeout(() => {
          if (!button.isConnected) return;
          button.setLoading(false);
          sync();
          if (!button.disabled) showToast(`已刷新 ${getName()} 模型列表`, 'success');
        }, 500);
      },
    });
    sync();
    return { button, sync };
  }

  function openOfficialProviderSubpage(providerId, { fromPicker = false, onBack } = {}) {
    const provider = providersState.find(p => p.id === providerId);
    if (!provider) return;

    const draft = {
      authMode: provider.authMode,
      apiKey: provider.apiKey,
      baseUrl: provider.baseUrl,
      headers: (provider.headers || []).map(h => ({ ...h })),
      models: provider.models.map(m => ({ ...m })),
    };
    let modelQuery = '';

    const isDirty = () => draft.models.some((m, i) => m.enabled !== provider.models[i].enabled) ||
      draft.authMode !== provider.authMode || (draft.authMode === 'apikey' && (
        draft.apiKey !== provider.apiKey || draft.baseUrl !== provider.baseUrl ||
        JSON.stringify(normalizeHeaders(draft.headers)) !== JSON.stringify(normalizeHeaders(provider.headers))
      ));

    settingsModal.pushSubpage({
      title: provider.name,
      layout: 'single',
      onBack,
      isDirty,
      render(container, ctx) {
        const sAuth = createFormSection('连接配置');
        const keyLabel = keyLabels[provider.id] || 'API Key';
        const supports = provider.supports || ['oauth', 'apikey'];
        if (supports.length > 1) {
          const authSeg = createSegmented({
            value: draft.authMode,
            options: [
              { value: 'oauth', label: 'OAuth 账号' },
              { value: 'apikey', label: keyLabel },
            ],
            onChange(next) {
              draft.authMode = next;
              ctx.rerender();
            },
          });
          sAuth.append(createSettingRow('认证方式', authSeg.root));
        }

        const authorized = provider.connected && provider.authMode === 'oauth';
        const disconnectLabel = authorized ? '取消授权' : '断开连接';
        const disconnectBtn = provider.connected
          ? createButton(disconnectLabel, {
              variant: 'destructive',
              onClick: () => openConfirmDialog({
                title: authorized ? `取消 ${provider.name} 的授权？` : `断开与 ${provider.name} 的连接？`,
                description: authorized
                  ? '将清除已保存的授权凭据，之后可以重新授权。'
                  : '将清除当前保存的凭据，你可以随时重新配置。',
                cancelLabel: authorized ? '保留授权' : '取消',
                confirmLabel: disconnectLabel,
                onConfirm() {
                  provider.connected = false;
                  provider.apiKey = '';
                  draft.apiKey = '';
                  showToast(authorized ? `已取消 ${provider.name} 的授权` : `${provider.name} 已断开`);
                  if (fromPicker) {
                    ctx.rerender();
                  } else {
                    settingsModal.clearSubpages({ refreshRoot: true });
                  }
                },
              }),
            })
          : null;

        let keyField, headersSection;
        const oauth = draft.authMode === 'oauth';
        const refresh = createModelRefresh(() => provider.name, () => oauth ? authorized : !!draft.apiKey.trim());
        if (oauth) {
          const authorize = createButton(authorized ? '重新授权' : '前往授权', {
            variant: provider.connected ? 'default' : 'primary',
            onClick() {
              openOAuthFlowSubpage(provider, {
                onSuccess() {
                  const wasConnected = provider.connected;
                  provider.authMode = 'oauth';
                  provider.connected = true;
                  showToast(`${provider.name} 授权成功`, 'success');
                  if (fromPicker && !wasConnected) {
                    settingsModal.clearSubpages({ refreshRoot: true });
                  } else {
                    ctx.back({ force: true });
                    ctx.rerender();
                  }
                },
              });
            },
          });
          sAuth.append(createSettingRow('OAuth 授权', authorized ? [disconnectBtn, authorize] : authorize));
        } else {
          const keyInput = createPasswordInput({ placeholder: keyLabels[provider.id] || 'sk-...', value: draft.apiKey });
          keyField = createField(keyInput.root);
          keyInput.input.oninput = () => {
            draft.apiKey = keyInput.input.value;
            keyField.setError('');
            refresh.sync();
          };
          const urlInput = el('input', 'ui-input');
          urlInput.value = draft.baseUrl;
          urlInput.placeholder = '默认地址（可选填代理地址）';
          urlInput.oninput = () => { draft.baseUrl = urlInput.value; };
          sAuth.append(
            createSettingRow(keyLabel, keyField.root, { fullWidth: true }),
            createSettingRow('接口地址', urlInput, { fullWidth: true }),
          );
          headersSection = createHeadersSection(draft.headers);
        }
        if (disconnectBtn && !(oauth && authorized)) {
          sAuth.append(createSettingRow(authorized ? '当前 OAuth 授权' : '当前连接', disconnectBtn));
        }

        const searchModels = createSearchInput({
          placeholder: '搜索模型…',
          onChange(q) {
            modelQuery = q;
            renderModelRows();
          },
        });
        searchModels.input.value = modelQuery;
        const sModels = createFormSection('可用模型', { actions: [searchModels.root, refresh.button] });
        const headAnchor = sModels.firstElementChild;

        function renderModelRows() {
          while (headAnchor.nextSibling) headAnchor.nextSibling.remove();
          const q = modelQuery.trim().toLowerCase();
          const matched = draft.models.filter(m =>
            !q || `${m.name} ${m.id}`.toLowerCase().includes(q));
          if (!matched.length) {
            sModels.append(createEmptyState({ title: q ? '无匹配模型' : '暂无可用对话模型' }));
            return;
          }
          for (const m of matched) {
            const sw = createSwitch({
              checked: m.enabled,
              label: m.name, disabled: oauth && !authorized,
              onChange(v) { m.enabled = v; },
            });
            sModels.append(createSettingRow(m.name || m.id, sw.root, modelRowOptions(m)));
          }
        }
        if (modelQuery) searchModels.input.dispatchEvent(new Event('input'));
        else renderModelRows();

        if (sAuth.children.length > 1) container.append(sAuth);
        if (headersSection) container.append(headersSection.root);
        container.append(sModels);
        if (oauth && !authorized) return;
        const save = createButton('保存', {
          variant: 'submit',
          onClick() {
            if (!oauth) {
              if (!draft.apiKey.trim()) return keyField.fail(`请输入 ${keyLabel}`);
              if (!headersSection.validate()) return;
              provider.authMode = 'apikey';
              provider.apiKey = draft.apiKey;
              provider.baseUrl = draft.baseUrl;
              provider.headers = normalizeHeaders(draft.headers);
              provider.connected = true;
            }
            provider.models = draft.models;
            if (fromPicker) settingsModal.clearSubpages({ refreshRoot: true });
            else ctx.back();
            showToast('服务商设置已保存', 'success');
          },
        });
        setFormActions(container, { submit: save, isDirty });
      },
    });
  }

  function openCustomProviderSubpage(existing) {
    // 模型由编辑页直接保存；服务商表单只管理连接信息和开关。
    const models = existing?.models ?? [];
    const switches = new Map();
    const draft = {
      name: existing?.name ?? '',
      protocol: existing?.protocol ?? 'openai-completions',
      baseUrl: existing?.baseUrl ?? '',
      apiKey: existing?.apiKey ?? '',
      headers: structuredClone(existing?.headers ?? []),
    };
    const snapshot = () => JSON.stringify({ ...draft, headers: normalizeHeaders(draft.headers) });
    const initialSnapshot = snapshot();
    const isDirty = () => switches.size > 0 || snapshot() !== initialSnapshot;

    function openModelEditorSubpage(source, onSaved) {
      const modelDraft = source
        ? { ...source, cost: { input: '', output: '', cacheRead: '', cacheWrite: '', ...(source.cost || {}) } }
        : {
            id: '',
            name: '',
            contextWindow: 128000,
            maxTokens: 8192,
            image: false,
            thinking: false,
            cost: { input: '', output: '', cacheRead: '', cacheWrite: '' },
            enabled: true,
          };
      // 初值是数字，输入框回传字符串。按显示值比较，保留空值与 0 的区别。
      const modelSnapshot = () => JSON.stringify(modelDraft, (_, value) =>
        typeof value === 'number' ? String(value) : value);
      const initialModelSnapshot = modelSnapshot();
      const modelChanged = () => modelSnapshot() !== initialModelSnapshot;

      settingsModal.pushSubpage({
        title: source ? (source.name || source.id) : '添加模型',
        layout: 'single',
        refreshParent: false,
        isDirty: modelChanged,
        render(container, ctx) {
          const sInfo = createFormSection('模型信息');

          const idInput = el('input', 'ui-input');
          idInput.placeholder = '如 deepseek-r1';
          idInput.value = modelDraft.id;
          const idField = createField(idInput);
          idInput.oninput = () => {
            modelDraft.id = idInput.value;
            idField.setError('');
          };

          const nameInput = el('input', 'ui-input');
          nameInput.placeholder = '选填，默认使用模型 ID';
          nameInput.value = modelDraft.name;
          nameInput.oninput = () => { modelDraft.name = nameInput.value; };

          const ctxInput = el('input', 'ui-input');
          ctxInput.inputMode = 'numeric';
          ctxInput.placeholder = '128000';
          ctxInput.value = modelDraft.contextWindow ? String(modelDraft.contextWindow) : '';
          const ctxField = createField(ctxInput);
          ctxInput.oninput = () => {
            modelDraft.contextWindow = ctxInput.value.trim();
            ctxField.setError('');
          };

          const maxTokInput = el('input', 'ui-input');
          maxTokInput.inputMode = 'numeric';
          maxTokInput.placeholder = '8192';
          maxTokInput.value = modelDraft.maxTokens ? String(modelDraft.maxTokens) : '';
          const maxTokField = createField(maxTokInput);
          maxTokInput.oninput = () => {
            modelDraft.maxTokens = maxTokInput.value.trim();
            maxTokField.setError('');
          };

          sInfo.append(
            createSettingRow('模型 ID', idField.root),
            createSettingRow('显示名称', nameInput),
            createSettingRow('上下文窗口', ctxField.root),
            createSettingRow('最大输出', maxTokField.root),
          );

          const sCap = createFormSection('模型能力');
          const textRow = createSwitchRow('文本输入', { checked: true, disabled: true });
          const imageRow = createSwitchRow('图片输入', {
            checked: Boolean(modelDraft.image),
            onChange(v) { modelDraft.image = v; },
          });
          const thinkRow = createSwitchRow('思考推理', {
            checked: Boolean(modelDraft.thinking),
            onChange(v) { modelDraft.thinking = v; },
          });
          sCap.append(textRow.root, imageRow.root, thinkRow.root);

          const sCost = createFormSection('计费单价（美元 / 百万 Token）');
          const costFields = {};
          for (const [key, label, ph] of [
            ['input', '输入单价', '0'],
            ['output', '输出单价', '0'],
            ['cacheRead', '缓存读取', '0'],
            ['cacheWrite', '缓存写入', '0'],
          ]) {
            const inp = el('input', 'ui-input');
            inp.inputMode = 'decimal';
            inp.placeholder = ph;
            const raw = modelDraft.cost[key];
            inp.value = raw === '' || raw == null ? '' : String(raw);
            const fld = createField(inp);
            inp.oninput = () => {
              modelDraft.cost[key] = inp.value.trim();
              fld.setError('');
            };
            costFields[key] = { inp, fld };
            sCost.append(createSettingRow(label, fld.root));
          }

          const deleteModelBtn = source && models.length > 1
            ? createButton('移除模型', {
                variant: 'destructive',
                onClick: () => openConfirmDialog({
                  title: `移除「${source.name || source.id}」？`,
                  description: `将从 ${existing.name} 移除此模型。`,
                  confirmLabel: '移除',
                  onConfirm() {
                    switches.delete(source);
                    models.splice(models.indexOf(source), 1);
                    ctx.back();
                    onSaved();
                  },
                }),
              })
            : null;

          const saveModelBtn = createButton('保存', {
            variant: 'submit',
            onClick() {
              const id = idInput.value.trim();
              if (!id) return idField.fail('请输入模型 ID');
              if (models.some(m => m !== source && m.id === id)) return idField.fail('模型 ID 已存在');
              const ctxRaw = ctxInput.value.trim();
              const ctxNum = ctxRaw ? Number(ctxRaw) : 128000;
              if (ctxRaw && (!Number.isInteger(ctxNum) || ctxNum <= 0)) {
                ctxField.fail('请输入正整数');
                return;
              }
              const maxRaw = maxTokInput.value.trim();
              const maxNum = maxRaw ? Number(maxRaw) : 8192;
              if (maxRaw && (!Number.isInteger(maxNum) || maxNum <= 0)) {
                maxTokField.fail('请输入正整数');
                return;
              }
              const parsedCost = {};
              for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) {
                const raw = costFields[key].inp.value.trim();
                const num = raw ? Number(raw) : 0;
                if (raw && (!Number.isFinite(num) || num < 0)) {
                  costFields[key].fld.fail('请输入非负数字');
                  return;
                }
                parsedCost[key] = num;
              }
              const saved = {
                id,
                name: nameInput.value.trim() || id,
                contextWindow: ctxNum,
                maxTokens: maxNum,
                image: Boolean(modelDraft.image),
                thinking: Boolean(modelDraft.thinking),
                cost: parsedCost,
                enabled: modelDraft.enabled !== false,
              };
              if (source) {
                if (model.selected === `${existing.id}/${source.id}`) model.selected = `${existing.id}/${id}`;
                if (defaultModelState.provider === existing.id && defaultModelState.model === source.id) {
                  defaultModelState.model = id;
                }
                Object.assign(source, saved);
              } else {
                models.push(saved);
              }
              ctx.back();
              onSaved();
              showToast(existing ? '模型已保存' : '服务商和模型已保存', 'success');
            },
          });

          container.append(sInfo, sCap, sCost);
          setFormActions(container, { left: deleteModelBtn, submit: saveModelBtn, isDirty: modelChanged });
        },
      });
    }

    settingsModal.pushSubpage({
      title: existing ? existing.name : '自定义兼容接口',
      layout: 'single',
      isDirty,
      render(container, ctx) {
        const sBase = createFormSection('基础信息');
        const nameInput = el('input', 'ui-input');
        nameInput.placeholder = '例如 DeepSeek / Ollama';
        nameInput.value = draft.name;
        nameInput.oninput = () => { draft.name = nameInput.value; };

        const protoSelect = createSelect({
          label: '接口协议',
          value: draft.protocol || 'openai-completions',
          variant: 'filled',
          options: API_PROTOCOLS,
          onChange(v) { draft.protocol = v; syncActions(); },
        });

        const urlInput = el('input', 'ui-input');
        urlInput.placeholder = 'https://api.example.com/v1';
        urlInput.value = draft.baseUrl;
        const urlField = createField(urlInput);
        urlInput.oninput = () => {
          draft.baseUrl = urlInput.value;
          urlField.setError('');
          refresh.sync();
        };

        const keyInput = createPasswordInput({ placeholder: '输入 API Key（选填）', value: draft.apiKey });
        keyInput.input.oninput = () => { draft.apiKey = keyInput.input.value; };

        sBase.append(
          createSettingRow('服务商名称', nameInput),
          createSettingRow('接口协议', protoSelect.root),
          createSettingRow('接口地址', urlField.root, { fullWidth: true }),
          createSettingRow('API Key', keyInput.root, { fullWidth: true }),
        );
        const headersSection = createHeadersSection(draft.headers);

        function validEndpoint() {
          const url = draft.baseUrl.trim();
          return /^https?:\/\//i.test(url) && URL.canParse(url);
        }
        function validateProvider() {
          if (!validEndpoint()) {
            urlField.fail(draft.baseUrl.trim() ? '请输入以 http:// 或 https:// 开头的接口地址' : '请输入接口地址');
            return false;
          }
          return headersSection.validate();
        }

        function saveProvider() {
          const provider = existing ?? { id: 'custom-' + Date.now(), custom: true, connected: true, models };
          Object.assign(provider, draft, {
            name: draft.name.trim() || '自定义服务商',
            baseUrl: draft.baseUrl.trim(),
            headers: normalizeHeaders(draft.headers),
          });
          for (const [model, enabled] of switches) model.enabled = enabled;
          if (existing) ctx.back();
          else {
            providersState.push(provider);
            settingsModal.clearSubpages({ refreshRoot: true });
          }
          return provider;
        }

        function editModel(model) {
          if (!existing && !validateProvider()) return;
          openModelEditorSubpage(model, () => {
            if (existing) {
              syncModel();
              ctx.rerender();
            } else {
              // 首个模型和新服务商一起保存，取消编辑则两者都不创建。
              const provider = saveProvider();
              openCustomProviderSubpage(provider);
            }
          });
        }

        const refresh = createModelRefresh(() => draft.name || '服务商', validEndpoint);
        const addModelBtn = createButton('添加模型', { icon: 'plus', onClick: () => editModel() });
        const sList = createFormSection('模型列表', { actions: [refresh.button, addModelBtn] });
        for (const m of models) {
          const sw = createSwitch({
            checked: switches.get(m) ?? m.enabled,
            label: m.name || m.id,
            onChange(v) {
              if (v === m.enabled) switches.delete(m);
              else switches.set(m, v);
            },
          });
          sList.append(createSettingRow(
            m.name || m.id,
            [
              createIconButton('settings', {
                label: `配置模型：${m.name || m.id}`,
                onClick: () => editModel(m),
              }),
              sw.root,
            ],
            modelRowOptions(m),
          ));
        }

        const deleteBtn = existing
          ? createButton('删除服务商', {
              variant: 'destructive',
              onClick: () => openConfirmDialog({
                title: `删除「${existing.name}」？`,
                description: '删除后该服务商及其模型配置将从本地移除。',
                confirmLabel: '删除',
                onConfirm() {
                  const idx = providersState.findIndex(p => p.id === existing.id);
                  if (idx >= 0) providersState.splice(idx, 1);
                  showToast(`已删除「${existing.name}」`, 'success');
                  settingsModal.clearSubpages({ refreshRoot: true });
                },
              }),
            })
          : null;

        const saveBtn = createButton('保存', {
          variant: 'submit',
          onClick() {
            if (!validateProvider()) return;
            saveProvider();
            showToast('服务商设置已保存', 'success');
          },
        });

        container.append(sBase, headersSection.root, sList);
        const syncActions = setFormActions(container, { left: deleteBtn, submit: saveBtn, isDirty });
      },
    });
  }

  function openAddProviderSubpage() {
    function providerRow(name, badges, onClick) {
      const choice = createSettingRow(name, iconEl('chevronRight'), { badges, onClick });
      choice.ariaLabel = `配置 ${name}`;
      return choice;
    }

    let query = '';
    settingsModal.pushSubpage({
      title: '添加服务商',
      layout: 'single',
      render(container) {
        const search = createSearchInput({
          placeholder: '搜索服务商…',
          onChange(q) {
            query = q;
            renderPickerList();
          },
        });
        search.input.value = query;

        const customRow = providerRow(
          'Custom', ['OpenAI', 'Anthropic', 'Gemini'],
          () => openCustomProviderSubpage(),
        );

        container.append(search.root, customRow);

        function renderPickerList() {
          while (customRow.nextSibling) customRow.nextSibling.remove();
          const q = query.trim().toLowerCase();
          const available = providersState.filter(p => !p.custom && !p.connected);
          const matched = available.filter(p =>
            !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));

          if (!matched.length) {
            if (q && 'custom'.includes(q)) return;
            container.append(createEmptyState({
              title: available.length ? '未找到匹配服务商' : '暂无更多可添加的服务商',
            }));
            return;
          }

          for (const p of matched) {
            const badges = (p.supports || []).map(m => m === 'oauth' ? 'OAuth' : keyLabels[p.id] || 'API Key');
            container.append(providerRow(p.name, badges, () =>
              openOfficialProviderSubpage(p.id, {
                fromPicker: true,
                onBack: renderPickerList,
              }),
            ));
          }
        }

        renderPickerList();
      },
    });
  }

  function renderModelsPane(content) {
    content.replaceChildren();
    syncModel();

    const connectedProviders = providersState.filter(p => p.connected);
    if (!connectedProviders.some(p => p.id === defaultModelState.provider)) {
      const current = connectedProviders.find(p => model.selected?.startsWith(p.id + '/'));
      defaultModelState.provider = current?.id ?? connectedProviders[0]?.id ?? '';
      defaultModelState.model = current ? model.selected.slice(current.id.length + 1) : '';
    }
    const s1 = createFormSection('默认模型');
    const defProvider = createSelect({
      value: defaultModelState.provider,
      options: connectedProviders.length
        ? connectedProviders.map(p => ({ value: p.id, label: p.name }))
        : [{ value: '', label: '暂无已连接的服务商' }],
      onChange(next) {
        if (next === defaultModelState.provider) return;
        defaultModelState.provider = next;
        defaultModelState.model = '';
        syncDefaultModel();
      },
    });
    defProvider.root.disabled = !connectedProviders.length;
    const providerRow = createSettingRow('默认服务商', defProvider.root);
    s1.append(providerRow);

    // 只替换联动的模型行，保留服务商选择器及其键盘焦点。
    let modelRow;
    function syncDefaultModel() {
      modelRow?.remove();
      const provider = connectedProviders.find(p => p.id === defaultModelState.provider);
      if (!provider) return;
      const providerModels = enabledModels(provider).map(m => ({ value: m.id, label: m.name || m.id }));
      if (!providerModels.some(m => m.value === defaultModelState.model)) {
        defaultModelState.model = providerModels[0]?.value || '';
      }
      const defModel = createSelect({
        value: defaultModelState.model,
        options: providerModels.length ? providerModels : [{ value: '', label: '暂无可用模型' }],
        onChange(next) {
          defaultModelState.model = next;
        },
      });
      modelRow = createSettingRow('默认模型', defModel.root);
      providerRow.after(modelRow);
    }
    syncDefaultModel();

    const defThinking = createSelect({
      value: defaultModelState.thinking,
      options: THINKING_LEVEL_OPTIONS,
      onChange(next) {
        defaultModelState.thinking = next;
      },
    });
    defThinking.root.classList.add('pv-default-thinking');
    s1.append(
      createSettingRow('默认思考等级', defThinking.root),
      createSettingRow(systemPromptEntry.title, createButton('编辑', {
        onClick: () => openPromptPage(settingsModal, systemPrompt),
      })),
    );

    const sCompact = createFormSection('上下文压缩');
    function tokenRow(label, key) {
      const input = el('input', 'ui-input');
      input.inputMode = 'numeric';
      input.value = String(compactionState[key]);
      input.onchange = () => {
        const n = Number(input.value.trim());
        if (!Number.isInteger(n) || n <= 0) {
          input.value = String(compactionState[key]);
          showToast(`${label} 需为正整数，已恢复原值`, 'error');
          return;
        }
        input.value = String(n);
        if (n === compactionState[key]) return;
        compactionState[key] = n;
        showToast(`${label} 已保存`, 'success');
      };
      return createSettingRow(label, input);
    }
    const tokenRows = [tokenRow('预留 Token', 'reserveTokens'), tokenRow('保留最近 Token', 'keepRecentTokens')];
    function syncTokenRows() {
      for (const row of tokenRows) row.hidden = !compactionState.enabled;
    }
    const compactToggle = createSwitchRow('自动压缩', {
      checked: compactionState.enabled,
      onChange(v) {
        compactionState.enabled = v;
        syncTokenRows();
      },
    });
    sCompact.append(compactToggle.root, ...tokenRows);
    syncTokenRows();

    const addProvider = mobile
      ? createIconButton('plus', { label: '添加服务商', onClick: openAddProviderSubpage })
      : createButton('添加服务商', { icon: 'plus', onClick: openAddProviderSubpage });
    const s2 = createFormSection('服务商', { actions: addProvider });
    if (connectedProviders.length) {
      for (const p of connectedProviders) {
        s2.append(createSettingRow(
          p.name,
          createButton('管理', {
            onClick() {
              if (p.custom) openCustomProviderSubpage(p);
              else openOfficialProviderSubpage(p.id);
            },
          }),
          { description: `${enabledModels(p).length} 个模型` },
        ));
      }
    } else {
      s2.append(createEmptyState({ icon: 'cpu', title: '尚未添加服务商' }));
    }
    content.append(s1, sCompact, s2);
  }

  function renderAdvancedPane(content) {
    content.replaceChildren();
    const draft = structuredClone(advancedState);
    const defaults = advancedDefaults();

    const fields = [];
    function integerRow(label, key, { group, min = 0 } = {}) {
      const input = el('input', 'ui-input');
      input.inputMode = 'numeric';
      const field = createField(input);
      const values = () => group ? draft[group] : draft;
      input.value = values()[key];
      input.oninput = () => {
        values()[key] = input.value.trim();
        field.setError('');
      };
      fields.push({ input, field, key, values, min });
      return createSettingRow(label, field.root);
    }
    const sBudget = createFormSection('思考预算（Token）');
    for (const [key, label] of [['minimal', '极低'], ['low', '低'], ['medium', '中'], ['high', '高']]) {
      sBudget.append(integerRow(label, key, { group: 'budgets', min: 1 }));
    }

    const sConn = createFormSection('连接与缓存');
    const transportSeg = createSegmented({
      value: draft.transport,
      options: [
        { value: 'auto', label: '自动' },
        { value: 'sse', label: 'SSE' },
        { value: 'websocket', label: 'WebSocket' },
      ],
      onChange(v) { draft.transport = v; },
    });
    const cacheSeg = createSegmented({
      value: draft.cacheWarming,
      options: [
        { value: 'off', label: '关闭' },
        { value: 'streaming', label: '流式' },
        { value: 'idle', label: '空闲' },
      ],
      onChange(v) { draft.cacheWarming = v; },
    });
    sConn.append(
      createSettingRow('传输方式', transportSeg.root),
      createSettingRow('缓存预热', cacheSeg.root),
    );

    const sRetry = createFormSection('重试与超时');
    const retryRow = createSwitchRow('自动重试', {
      checked: draft.retryEnabled,
      onChange(v) { draft.retryEnabled = v; },
    });
    sRetry.append(
      retryRow.root,
      integerRow('最大重试次数', 'maxRetries'),
      integerRow('重试间隔 (ms)', 'baseDelayMs'),
      integerRow('空闲超时 (ms)', 'httpIdleTimeoutMs'),
    );

    const snapshot = state => JSON.stringify(state, (_, value) => typeof value === 'number' ? String(value) : value);
    rootDirty = () => snapshot(draft) !== snapshot(advancedState);
    const resetBtn = createButton('恢复默认', {
      onClick() {
        Object.assign(draft, structuredClone(defaults));
        transportSeg.setValue(draft.transport);
        cacheSeg.setValue(draft.cacheWarming);
        retryRow.input.checked = draft.retryEnabled;
        for (const { input, field, key, values } of fields) {
          input.value = values()[key];
          field.setError('');
        }
        syncActions();
      },
    });
    const saveBtn = createButton('保存', {
      variant: 'submit',
      onClick() {
        for (const { input, field, min } of fields) {
          const n = Number(input.value);
          if (!input.value.trim() || !Number.isInteger(n) || n < min) {
            field.fail(min ? '请输入正整数' : '请输入非负整数');
            return;
          }
        }
        for (const { input, key, values } of fields) {
          values()[key] = Number(input.value);
          input.value = values()[key];
        }
        Object.assign(advancedState, structuredClone(draft));
        syncActions();
        showToast('高级设置已保存', 'success');
      },
    });

    content.append(sBudget, sConn, sRetry);
    const syncActions = setFormActions(content, {
      secondary: resetBtn, submit: saveBtn, isDirty: rootDirty,
      syncSecondary: () => { resetBtn.disabled = snapshot(draft) === snapshot(defaults); },
    });
  }

  stage.append(settingsModal.root);
  settingsModal.root.tabIndex = -1;
  stage.onpointerdown = event => {
    if (event.target !== stage) return;
    event.preventDefault();
    settingsModal.requestClose();
  };

  const openSettingsCategory = async (id, page) => {
    if (id && !await settingsModal.select(id)) return false;
    closeMenu();
    settingsTrigger = document.activeElement;
    app.inert = true;
    document.body.append(stage);
    if (mobile) stopTracking = mobile.trackSettings(settingsModal.root);
    document.body.addEventListener('keydown', onSettingsKey);
    settingsModal.root.focus({ preventScroll: true });
    if (page === archiveEntry.page) showHistory();
    else if (page === systemPromptEntry.page) openPromptPage(settingsModal, systemPrompt);
    else if (page) workspaces.open(page, settingsModal);
    return true;
  };

  return {
    settingsModal, openSettingsCategory, modelGroups, syncModel, revealSetting,
    closeToChat() {
      returnToChat = !!mobile;
      settingsModal.requestClose();
    },
  };
}
