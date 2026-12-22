export const keyLabels = {
  'amazon-bedrock': 'AWS 凭据',
  'google-vertex': 'Google Cloud 凭据',
  'github-copilot': 'Token',
  huggingface: 'Token',
};
function builtinProvider(id, name, supports, models) {
  return {
    id, name, supports, models,
    custom: false,
    connected: false,
    authMode: supports.includes('apikey') ? 'apikey' : 'oauth',
    baseUrl: '',
    apiKey: '',
    headers: [],
  };
}

export function createProviders() {
  return [
    {
      id: 'anthropic',
      name: 'Anthropic',
      custom: false,
      connected: true,
      supports: ['oauth', 'apikey'],
      authMode: 'oauth',
      baseUrl: '',
      apiKey: '',
      headers: [],
      models: [
        { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
        { id: 'claude-opus-4.5', name: 'Claude Opus 4.5', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
        { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', contextWindow: 200000, maxTokens: 8192, image: true, thinking: false, enabled: false },
      ],
    },
    builtinProvider('openai', 'OpenAI', ['oauth', 'apikey'], [
      { id: 'gpt-5', name: 'GPT-5', contextWindow: 256000, maxTokens: 16384, image: true, thinking: true, enabled: true },
      { id: 'gpt-5-mini', name: 'GPT-5 Mini', contextWindow: 128000, maxTokens: 16384, image: true, thinking: true, enabled: true },
      { id: 'gpt-4o-mini', name: 'GPT-4o Mini', contextWindow: 128000, maxTokens: 16384, image: true, thinking: false, enabled: false },
    ]),
    builtinProvider('google', 'Google Gemini', ['apikey'], [
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', contextWindow: 1000000, maxTokens: 65536, image: true, thinking: true, enabled: true },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', contextWindow: 1000000, maxTokens: 65536, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('github-copilot', 'GitHub Copilot', ['oauth', 'apikey'], [
      { id: 'gpt-4.1', name: 'GPT-4.1', contextWindow: 128000, maxTokens: 16384, image: true, thinking: false, enabled: true },
      { id: 'claude-sonnet-4', name: 'Claude Sonnet 4', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('openrouter', 'OpenRouter', ['oauth', 'apikey'], [
      { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
      { id: 'deepseek/deepseek-r1', name: 'DeepSeek R1', contextWindow: 128000, maxTokens: 16384, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('xai', 'xAI', ['oauth', 'apikey'], [
      { id: 'grok-3', name: 'Grok 3', contextWindow: 131072, maxTokens: 16384, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('groq', 'Groq', ['apikey'], [
      { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B', contextWindow: 128000, maxTokens: 8192, image: false, thinking: false, enabled: true },
    ]),
    builtinProvider('mistral', 'Mistral', ['apikey'], [
      { id: 'mistral-large-latest', name: 'Mistral Large', contextWindow: 128000, maxTokens: 8192, image: false, thinking: false, enabled: true },
    ]),
    builtinProvider('azure', 'Azure OpenAI', ['apikey'], [
      { id: 'gpt-5', name: 'GPT-5', contextWindow: 256000, maxTokens: 16384, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('amazon-bedrock', 'Amazon Bedrock', ['apikey'], [
      { id: 'amazon.nova-2-lite-v1:0', name: 'Nova 2 Lite', contextWindow: 1000000, maxTokens: 65535, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('ant-ling', 'Ant Ling', ['apikey'], [
      { id: 'Ling-3.0-flash', name: 'Ling 3.0 Flash', contextWindow: 262144, maxTokens: 32768, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('baseten', 'Baseten', ['apikey'], [
      { id: 'deepseek-ai/DeepSeek-V4-Pro-0813', name: 'DeepSeek V4 Pro 0813', contextWindow: 1048576, maxTokens: 262144, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('cerebras', 'Cerebras', ['apikey'], [
      { id: 'gpt-oss-120b', name: 'GPT OSS 120B', contextWindow: 131072, maxTokens: 40960, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('cloudflare-ai-gateway', 'Cloudflare AI Gateway', ['apikey'], [
      { id: 'claude-fable-5', name: 'Claude Fable 5', contextWindow: 1000000, maxTokens: 128000, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('cloudflare-workers-ai', 'Cloudflare Workers AI', ['apikey'], [
      { id: '@cf/daily-co/phonellm-mini-alpha-2', name: 'PhoneLLM Mini Alpha 2', contextWindow: 262140, maxTokens: 262140, image: false, thinking: false, enabled: true },
    ]),
    builtinProvider('fireworks', 'Fireworks', ['apikey'], [
      { id: 'accounts/fireworks/models/deepseek-v4p1-flash', name: 'DeepSeek V4.1 Flash', contextWindow: 1048576, maxTokens: 384000, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('google-vertex', 'Google Vertex AI', ['apikey'], [
      { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash Preview', contextWindow: 1048576, maxTokens: 65536, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('huggingface', 'Hugging Face', ['apikey'], [
      { id: 'Amazon-FMR/Ergo', name: 'Ergo 1.0', contextWindow: 1048576, maxTokens: 131072, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('kimi-coding', 'Kimi For Coding', ['oauth', 'apikey'], [
      { id: 'k3', name: 'Kimi K3', contextWindow: 1048576, maxTokens: 1048576, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('meta', 'Meta', ['oauth', 'apikey'], [
      { id: 'muse-ember-1.0', name: 'Muse Ember', contextWindow: 1048576, maxTokens: 524288, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('minimax', 'MiniMax', ['apikey'], [
      { id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204800, maxTokens: 131072, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('minimax-cn', 'MiniMax CN', ['apikey'], [
      { id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204800, maxTokens: 131072, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('moonshotai', 'Moonshot AI', ['apikey'], [
      { id: 'kimi-k2.6', name: 'Kimi K2.6', contextWindow: 262144, maxTokens: 262144, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('moonshotai-cn', 'Moonshot AI CN', ['apikey'], [
      { id: 'kimi-k2.6', name: 'Kimi K2.6', contextWindow: 262144, maxTokens: 262144, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('nvidia', 'NVIDIA', ['apikey'], [
      { id: 'minimaxai/minimax-m3.1-flash', name: 'MiniMax-M3.1-Flash', contextWindow: 262144, maxTokens: 262144, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('openai-codex', 'OpenAI Codex', ['oauth'], [
      { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', contextWindow: 272000, maxTokens: 128000, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('opencode', 'OpenCode Zen', ['apikey'], [
      { id: 'claude-fable-5', name: 'Claude Fable 5', contextWindow: 1000000, maxTokens: 128000, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('opencode-go', 'OpenCode Go', ['apikey'], [
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', contextWindow: 1000000, maxTokens: 128000, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('qwen-token-plan', 'Qwen Token Plan Team', ['apikey'], [
      { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('qwen-token-plan-cn', 'Qwen Token Plan Team CN', ['apikey'], [
      { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('qwen-token-plan-individual', 'Qwen Token Plan Individual', ['apikey'], [
      { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('qwen-token-plan-individual-cn', 'Qwen Token Plan Individual CN', ['apikey'], [
      { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('radius', 'Radius', ['oauth', 'apikey'], [
      { id: 'balanced', name: 'Balanced', contextWindow: 1048576, maxTokens: 65536, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('together', 'Together', ['apikey'], [
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash', name: 'DeepSeek V4.1 Flash', contextWindow: 1048576, maxTokens: 384000, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('typesafe', 'TypeSafe', ['apikey'], []),
    builtinProvider('vercel-ai-gateway', 'Vercel AI Gateway', ['apikey'], [
      { id: 'alibaba/qwen-3-14b', name: 'Qwen3-14B', contextWindow: 40960, maxTokens: 16384, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('xiaomi', 'Xiaomi', ['apikey'], [
      { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('xiaomi-token-plan-ams', 'Xiaomi Token Plan AMS', ['apikey'], [
      { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('xiaomi-token-plan-cn', 'Xiaomi Token Plan CN', ['apikey'], [
      { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('xiaomi-token-plan-sgp', 'Xiaomi Token Plan SGP', ['apikey'], [
      { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
    ]),
    builtinProvider('zai', 'Z.AI', ['apikey'], [
      { id: 'glm-4.7', name: 'GLM-4.7', contextWindow: 202752, maxTokens: 131072, image: false, thinking: true, enabled: true },
    ]),
    builtinProvider('zai-coding-cn', 'Z.AI Coding CN', ['apikey'], [
      { id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxTokens: 131072, image: false, thinking: true, enabled: true },
    ]),
    {
      id: 'deepseek',
      name: 'DeepSeek',
      custom: true,
      connected: true,
      protocol: 'openai-completions',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-deepseek-demo-9876',
      headers: [{ key: 'X-Title', value: 'PiWeb' }],
      models: [
        {
          id: 'deepseek-chat',
          name: 'DeepSeek V4.1 Flash',
          contextWindow: 128000,
          maxTokens: 8192,
          image: false,
          thinking: true,
          cost: { input: 0.27, output: 1.1, cacheRead: 0.07, cacheWrite: 0.27 },
          enabled: true,
        },
        {
          id: 'deepseek-reasoner',
          name: 'DeepSeek R1',
          contextWindow: 128000,
          maxTokens: 16384,
          image: false,
          thinking: true,
          cost: { input: 0.55, output: 2.19, cacheRead: 0.14, cacheWrite: 0.55 },
          enabled: true,
        },
      ],
    },
  ];
}
