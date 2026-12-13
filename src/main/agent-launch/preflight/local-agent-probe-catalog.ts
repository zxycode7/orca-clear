import {
  getTuiAgentDetectCommands,
  TUI_AGENT_CONFIG
} from '../../../shared/agent-launch/catalog/tui-agent-config'
import { TUI_AGENT_DISPLAY_NAMES } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import { getAgentSessionOptionLaunchCatalog } from '../../../shared/agent-session/options/agent-session-option-catalog'
import type { BotAgent } from '../../../shared/bot-types'
import type {
  AgentCapabilityTag,
  LocalAgentProbeModel
} from '../../../shared/bots/local-agent-probe'

export type LocalAgentCredentialFileRule = {
  relPath: string
  dirEnvVar?: string
  requiredAnyJsonKey?: readonly string[]
}

export type LocalAgentCredentialCheck = {
  envVars: readonly string[]
  homeFiles?: readonly LocalAgentCredentialFileRule[]
  strictAuthClassification: boolean
}

export type LocalAgentProbeProfile = {
  agent: BotAgent
  displayName: string
  detectCommands: readonly string[]
  requiredCommands: readonly string[]
  capabilityTags: readonly AgentCapabilityTag[]
  loginCommand?: string
  installHint: string
  auth: LocalAgentCredentialCheck
}

type RawProfile = Omit<
  LocalAgentProbeProfile,
  'agent' | 'displayName' | 'detectCommands' | 'requiredCommands'
>

function profileEntry(
  capabilityTags: readonly AgentCapabilityTag[],
  loginCommand: string,
  installHint: string,
  envVars: readonly string[],
  homeFiles?: readonly (string | LocalAgentCredentialFileRule)[],
  strict = false
): RawProfile {
  return {
    capabilityTags,
    loginCommand,
    installHint,
    auth: {
      envVars,
      ...(homeFiles
        ? {
            homeFiles: homeFiles.map((item) =>
              typeof item === 'string' ? { relPath: item } : item
            )
          }
        : {}),
      strictAuthClassification: strict
    }
  }
}

const RAW_PROFILES: Readonly<Record<BotAgent, RawProfile>> = {
  claude: profileEntry(
    ['reasoning', 'coding', 'multimodal'],
    'claude login',
    'npm install -g @anthropic-ai/claude-code',
    ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
    [
      {
        relPath: '.claude.json',
        dirEnvVar: 'CLAUDE_CONFIG_DIR',
        requiredAnyJsonKey: ['oauthAccount', 'primaryApiKey']
      },
      '.claude/.credentials.json',
      { relPath: '.credentials.json', dirEnvVar: 'CLAUDE_CONFIG_DIR' }
    ],
    true
  ),
  codex: profileEntry(
    ['coding', 'reasoning'],
    'codex login',
    'npm install -g @openai/codex',
    ['OPENAI_API_KEY', 'CODEX_API_KEY'],
    [
      {
        relPath: '.codex/auth.json',
        dirEnvVar: 'CODEX_HOME',
        requiredAnyJsonKey: [
          'OPENAI_API_KEY',
          'tokens',
          'agent_identity',
          'personal_access_token',
          'bedrock_api_key'
        ]
      }
    ],
    true
  ),
  antigravity: profileEntry(
    ['reasoning', 'multimodal', 'coding'],
    'agy login',
    'Install Antigravity CLI (`agy`) from official release docs',
    ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    ['.gemini/oauth_creds.json', '.antigravity/auth.json', '.config/antigravity/auth.json'],
    true
  ),
  dsh: profileEntry(
    ['reasoning', 'coding'],
    'dsh login',
    'Install DeepSeek Harness (`dsh` / `dsh-tui`) locally',
    ['DEEPSEEK_API_KEY'],
    ['.dsh/config.json', '.config/dsh/config.json'],
    true
  ),
  kimi: profileEntry(
    ['reasoning', 'coding', 'fast'],
    'kimi login',
    'uv tool install kimi-cli',
    ['KIMI_API_KEY', 'MOONSHOT_API_KEY'],
    ['.kimi/credentials.json', '.kimi/config.toml', '.config/kimi/config.toml'],
    true
  ),
  opencode: profileEntry(
    ['coding', 'fast', 'local-offline'],
    'opencode auth login',
    'curl -fsSL https://opencode.ai/install | bash',
    ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'OLLAMA_HOST'],
    ['.local/share/opencode/auth.json', '.config/opencode/opencode.json']
  ),
  opencode2: profileEntry(
    ['coding', 'fast', 'local-offline'],
    'opencode2 auth login',
    'Install OpenCode 2 CLI locally',
    ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'OLLAMA_HOST'],
    ['.local/share/opencode/auth.json']
  ),
  cursor: profileEntry(
    ['coding', 'fast'],
    'cursor-agent login',
    'curl https://cursor.com/install -fsS | bash',
    ['CURSOR_API_KEY'],
    [
      { relPath: '.cursor/cli-config.json', requiredAnyJsonKey: ['authInfo'] },
      '.cursor/auth.json',
      '.config/cursor/auth.json'
    ],
    true
  ),
  pi: profileEntry(
    ['coding', 'fast', 'local-offline'],
    'pi login',
    'npm install -g @mariozechner/pi-coding-agent',
    ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'],
    ['.pi/agent/auth.json', '.pi/agent/settings.json']
  ),
  omp: profileEntry(
    ['coding', 'fast', 'local-offline'],
    'omp login',
    'Install OMP CLI from omp.sh',
    ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'],
    ['.omp/agent/auth.json']
  ),
  hermes: profileEntry(
    ['reasoning', 'coding', 'local-offline'],
    'hermes login',
    'Install Hermes CLI locally',
    ['HERMES_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'],
    ['.hermes/config.json']
  ),
  copilot: profileEntry(
    ['coding', 'fast'],
    'copilot login',
    'npm install -g @github/copilot',
    ['GITHUB_TOKEN', 'GH_TOKEN'],
    ['.config/github-copilot/hosts.json', '.config/gh/hosts.yml'],
    true
  ),
  grok: profileEntry(
    ['reasoning', 'fast'],
    'grok login',
    'Install Grok CLI locally',
    ['XAI_API_KEY', 'GROK_API_KEY'],
    ['.grok/auth.json', '.config/grok/auth.json'],
    true
  ),
  'qwen-code': profileEntry(
    ['coding', 'fast', 'local-offline'],
    'qwen auth',
    'npm install -g @qwen-code/qwen-code',
    ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY'],
    ['.qwen/settings.json']
  ),
  goose: profileEntry(
    ['coding', 'local-offline'],
    'goose configure',
    'brew install block-goose-cli',
    ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OLLAMA_HOST'],
    ['.config/goose/config.yaml']
  ),
  kiro: profileEntry(
    ['coding', 'reasoning'],
    'kiro-cli login',
    'Install Kiro CLI (`kiro-cli`) from kiro.dev',
    ['AWS_ACCESS_KEY_ID', 'AWS_PROFILE'],
    ['.kiro/config.json']
  ),
  aug: profileEntry(
    ['coding', 'reasoning'],
    'auggie login',
    'npm install -g @augmentcode/auggie',
    ['AUGMENT_API_TOKEN'],
    ['.augment/session.json']
  ),
  kilo: profileEntry(['coding', 'fast'], 'kilo auth', 'npm install -g @kilocode/cli', [
    'KILO_API_KEY'
  ]),
  'mimo-code': profileEntry(
    ['coding', 'fast'],
    'mimo login',
    'Install MiMo Code CLI (`mimo`) locally',
    ['MIMO_API_KEY']
  ),
  droid: profileEntry(
    ['coding', 'reasoning'],
    'droid login',
    'Install Factory Droid CLI (`droid`) locally',
    ['FACTORY_API_KEY']
  ),
  cline: profileEntry(['coding'], 'cline auth', 'npm install -g cline', [
    'CLINE_API_KEY',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY'
  ]),
  devin: profileEntry(['coding', 'reasoning'], 'devin login', 'Install Devin CLI locally', [
    'DEVIN_API_KEY'
  ]),
  codebuddy: profileEntry(
    ['coding', 'fast'],
    'codebuddy login',
    'npm install -g @tencent-ai/codebuddy-code',
    ['CODEBUDDY_API_KEY']
  )
}

export const PROBE_AGENT_ORDER: readonly BotAgent[] = [
  'claude',
  'codex',
  'antigravity',
  'dsh',
  'kimi',
  'opencode',
  'cursor',
  'pi',
  'omp',
  'hermes',
  'copilot',
  'grok',
  'qwen-code',
  'goose',
  'kiro',
  'aug',
  'kilo',
  'droid',
  'cline',
  'devin',
  'codebuddy',
  'mimo-code',
  'opencode2'
]

export function getLocalAgentProbeProfile(agent: BotAgent): LocalAgentProbeProfile {
  const raw = RAW_PROFILES[agent]
  const tuiConfig = TUI_AGENT_CONFIG[agent]
  return {
    agent,
    displayName: TUI_AGENT_DISPLAY_NAMES[agent] ?? agent,
    detectCommands: getTuiAgentDetectCommands(tuiConfig),
    requiredCommands: tuiConfig.detectRequiredCommands ?? [],
    ...raw
  }
}

export function getStaticProbeModels(agent: BotAgent): LocalAgentProbeModel[] {
  const catalog = getAgentSessionOptionLaunchCatalog(agent)
  if (!catalog) {
    return []
  }
  return catalog.models.map((model) => {
    const supportsReasoningEffort = model.options.some(
      (option) =>
        option.id === 'effort' ||
        option.id === 'thinking' ||
        option.id === 'reasoning_effort' ||
        option.category === 'thought_level'
    )
    return {
      id: model.id,
      label: model.label,
      ...(supportsReasoningEffort ? { supportsReasoningEffort: true } : {})
    }
  })
}
