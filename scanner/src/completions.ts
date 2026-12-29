// `huma completions <bash|zsh|fish>` — emit a shell-completion script to stdout.
//
// Install:
//   bash: huma completions bash > /etc/bash_completion.d/huma   (or source it)
//   zsh:  huma completions zsh > "${fpath[1]}/_huma"            (then exec zsh)
//   fish: huma completions fish > ~/.config/fish/completions/huma.fish
//
// We keep this dead-simple and hand-rolled — no completion framework dep. The
// surface to complete is small enough that this stays under 100 lines per shell.

import { readArgs } from './args.js';
import { DEFAULT_THRESHOLDS } from './score-and-sign.js';
import { c, fail } from './ui.js';

export const SUBCOMMANDS = [
  'init',
  'scan',
  'verify',
  'diff',
  'feedback',
  'doctor',
  'update',
  'completions',
];

const SCAN_FLAGS = [
  '--out',
  '--threshold',
  '--thresholds',
  '--verbosity',
  '--quiet',
  '--explain',
  '--no-resume',
  '--allow-partial',
  '--help',
];

const VERIFY_FLAGS = ['--public-key', '--help'];
const DIFF_FLAGS = ['--json', '--no-verify', '--public-key', '--help'];
const FEEDBACK_FLAGS = [
  '--source',
  '--confidence',
  '--chain',
  '--notes',
  '--file',
  '--out',
  '--help',
];
const UPDATE_FLAGS = ['--check', '--help'];

function bashScript(): string {
  return `# bash completion for huma
# Install: source this file, or place in /etc/bash_completion.d/huma

_huma_complete() {
  local cur prev cmd
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  cmd="\${COMP_WORDS[1]}"

  # First arg: subcommand
  if [ \${COMP_CWORD} -eq 1 ]; then
    COMPREPLY=( $(compgen -W "${SUBCOMMANDS.join(' ')}" -- "\${cur}") )
    return 0
  fi

  case "\${cmd}" in
    scan)
      COMPREPLY=( $(compgen -W "${SCAN_FLAGS.join(' ')}" -- "\${cur}") )
      [[ "\${cur}" != -* ]] && COMPREPLY+=( $(compgen -f -X '!*.csv' -- "\${cur}") )
      ;;
    verify|diff)
      [[ "\${cmd}" = "verify" ]] && COMPREPLY=( $(compgen -W "${VERIFY_FLAGS.join(' ')}" -- "\${cur}") )
      [[ "\${cmd}" = "diff"   ]] && COMPREPLY=( $(compgen -W "${DIFF_FLAGS.join(' ')}" -- "\${cur}") )
      [[ "\${cur}" != -* ]] && COMPREPLY+=( $(compgen -f -X '!*.json' -- "\${cur}") )
      ;;
    feedback)
      COMPREPLY=( $(compgen -W "${FEEDBACK_FLAGS.join(' ')}" -- "\${cur}") )
      ;;
    update)
      COMPREPLY=( $(compgen -W "${UPDATE_FLAGS.join(' ')}" -- "\${cur}") )
      ;;
    completions)
      COMPREPLY=( $(compgen -W "bash zsh fish" -- "\${cur}") )
      ;;
    *)
      COMPREPLY=()
      ;;
  esac
  return 0
}

complete -F _huma_complete huma
`;
}

function zshScript(): string {
  return `#compdef huma
# zsh completion for huma
# Install: place this file as _huma in any directory listed in $fpath, then exec zsh

_huma() {
  local context state line
  local -a subcommands
  subcommands=(
    'init:Interactive first-run setup (.env + signing keypair)'
    'scan:Score a CSV of wallet addresses, write signed report'
    'verify:Verify Ed25519 signature on a signed report'
    'diff:Compare two signed reports — band changes + added/removed'
    'feedback:Append post-scan outcomes — feeds the flywheel'
    'doctor:Env health check (API keys, RPC reach, corpus, signing key)'
    'update:Check npm for a newer version'
    'completions:Emit shell completion script'
  )

  _arguments -C \\
    '1: :->subcmd' \\
    '*::args:->args'

  case $state in
    subcmd)
      _describe 'subcommand' subcommands
      ;;
    args)
      case $words[1] in
        scan)
          _arguments \\
            '--out=[output basename]:path:_files' \\
            '--threshold=[exclude band threshold (default ${DEFAULT_THRESHOLDS.high})]:N' \\
            '--thresholds=[both bands as H:C (default ${DEFAULT_THRESHOLDS.high}:${DEFAULT_THRESHOLDS.clean})]:H:C' \\
            '--verbosity=[off|short|explanatory]:mode:(off short explanatory)' \\
            '--quiet[suppress output]' \\
            '--explain[per-wallet plain-English notes]' \\
            '--no-resume[ignore prior scan-state, start fresh]' \\
            '--allow-partial[sign a report without the wallets that failed]' \\
            '*:csv file:_files -g "*.csv"'
          ;;
        verify)
          _arguments \\
            '--public-key=[base64 public key override]' \\
            '*:report:_files -g "*.json"'
          ;;
        diff)
          _arguments \\
            '--json[emit diff as JSON]' \\
            '--no-verify[skip signature check]' \\
            '--public-key=[base64 public key override]' \\
            '*:report:_files -g "*.json"'
          ;;
        feedback)
          _arguments \\
            '--source=[label e.g. pilot-1]' \\
            '--confidence=[0..1]:N' \\
            '--chain=[evm|solana]:chain:(evm solana)' \\
            '--notes=[free text]' \\
            '--file=[bulk import CSV]:path:_files -g "*.csv"' \\
            '--out=[append to non-default file]:path:_files'
          ;;
        update)
          _arguments '--check[check only, do not install]'
          ;;
        completions)
          _arguments '1:shell:(bash zsh fish)'
          ;;
      esac
      ;;
  esac
}

_huma "$@"
`;
}

function fishScript(): string {
  // Use `complete -c huma -n "__fish_use_subcommand" -a "<sub>" -d "<desc>"` for subcommands
  // Then per-subcommand argument completion via __fish_seen_subcommand_from
  return `# fish completion for huma
# Install: place this file at ~/.config/fish/completions/huma.fish

# ── Subcommands ──
complete -c huma -n "__fish_use_subcommand" -a "init" -d "Interactive first-run setup"
complete -c huma -n "__fish_use_subcommand" -a "scan" -d "Score a CSV, write signed report"
complete -c huma -n "__fish_use_subcommand" -a "verify" -d "Verify Ed25519 signature"
complete -c huma -n "__fish_use_subcommand" -a "diff" -d "Compare two signed reports"
complete -c huma -n "__fish_use_subcommand" -a "feedback" -d "Append outcome to flywheel log"
complete -c huma -n "__fish_use_subcommand" -a "doctor" -d "Env health check"
complete -c huma -n "__fish_use_subcommand" -a "update" -d "Check for newer version"
complete -c huma -n "__fish_use_subcommand" -a "completions" -d "Emit shell completion script"

# ── scan flags ──
complete -c huma -n "__fish_seen_subcommand_from scan" -l out -d "output basename" -r
complete -c huma -n "__fish_seen_subcommand_from scan" -l threshold -d "exclude-band threshold (default ${DEFAULT_THRESHOLDS.high})"
complete -c huma -n "__fish_seen_subcommand_from scan" -l thresholds -d "H:C bands (default ${DEFAULT_THRESHOLDS.high}:${DEFAULT_THRESHOLDS.clean})"
complete -c huma -n "__fish_seen_subcommand_from scan" -l verbosity -d "off|short|explanatory" -xa "off short explanatory"
complete -c huma -n "__fish_seen_subcommand_from scan" -l quiet -d "suppress output"
complete -c huma -n "__fish_seen_subcommand_from scan" -l explain -d "per-wallet notes"
complete -c huma -n "__fish_seen_subcommand_from scan" -l no-resume -d "ignore prior scan-state"
complete -c huma -n "__fish_seen_subcommand_from scan" -l allow-partial -d "sign a report without the wallets that failed"

# ── verify flags ──
complete -c huma -n "__fish_seen_subcommand_from verify" -l public-key -d "base64 public key override"

# ── diff flags ──
complete -c huma -n "__fish_seen_subcommand_from diff" -l json -d "emit diff as JSON"
complete -c huma -n "__fish_seen_subcommand_from diff" -l no-verify -d "skip signature check"
complete -c huma -n "__fish_seen_subcommand_from diff" -l public-key -d "base64 public key override"

# ── feedback flags ──
complete -c huma -n "__fish_seen_subcommand_from feedback" -l source -d "label e.g. pilot-1"
complete -c huma -n "__fish_seen_subcommand_from feedback" -l confidence -d "0..1"
complete -c huma -n "__fish_seen_subcommand_from feedback" -l chain -d "evm|solana" -xa "evm solana"
complete -c huma -n "__fish_seen_subcommand_from feedback" -l notes -d "free text"
complete -c huma -n "__fish_seen_subcommand_from feedback" -l file -d "bulk import CSV" -r
complete -c huma -n "__fish_seen_subcommand_from feedback" -l out -d "append to non-default file" -r

# ── update flags ──
complete -c huma -n "__fish_seen_subcommand_from update" -l check -d "check only, do not install"

# ── completions args ──
complete -c huma -n "__fish_seen_subcommand_from completions" -xa "bash zsh fish"
`;
}

export async function runCompletions(args: string[]): Promise<number> {
  const parsed = readArgs(args, { help: 'boolean' });
  if (!parsed) return 2;
  if (parsed.flags.help) {
    process.stdout.write(`
  ${c.bold(c.pulseBright('huma completions'))}  ${c.dim(c.text3('emit a shell completion script'))}

  ${c.bold(c.pulseBright('USAGE'))}
    ${c.bold(c.text('huma completions'))} ${c.text2('<bash|zsh|fish>')}

  ${c.bold(c.pulseBright('INSTALL'))}
    ${c.text2('bash')}: ${c.text3('huma completions bash > /etc/bash_completion.d/huma')}
    ${c.text2('zsh')} : ${c.text3('huma completions zsh > "${fpath[1]}/_huma" && exec zsh')}
    ${c.text2('fish')}: ${c.text3('huma completions fish > ~/.config/fish/completions/huma.fish')}

`);
    return 0;
  }

  const [name, ...more] = parsed.positional;
  const shell = more.length > 0 ? '' : (name ?? '').toLowerCase();
  if (shell === 'bash') {
    process.stdout.write(bashScript());
    return 0;
  }
  if (shell === 'zsh') {
    process.stdout.write(zshScript());
    return 0;
  }
  if (shell === 'fish') {
    process.stdout.write(fishScript());
    return 0;
  }
  fail(
    'Specify one shell',
    'Usage: huma completions <bash|zsh|fish>  (try `huma completions --help`)'
  );
  return 2;
}
