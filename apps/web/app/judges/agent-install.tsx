"use client";
import { useState } from "react";

const CLIENTS = ["Claude Code", "Codex", "Any MCP client"] as const;

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="jd-copy"
      aria-label={`Copy ${label}`}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }, () => undefined);
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function Code({ text, label }: { text: string; label: string }) {
  return (
    <div className="jd-codebox">
      <pre className="jd-code" tabIndex={0}><code>{text}</code></pre>
      <Copy text={text} label={label} />
    </div>
  );
}

/* Install kibble-mcp in three steps, with the client picked in tabs. The commands are the package README's. */
export function AgentInstall({ repo }: { repo: string }) {
  const [client, setClient] = useState<(typeof CLIENTS)[number]>("Claude Code");
  const build = `git clone ${repo} && cd kibble\npnpm install\npnpm --filter kibble-mcp build`;
  const add =
    client === "Claude Code"
      ? `claude mcp add kibble -- node "$PWD/packages/kibble-mcp/dist/index.js"`
      : client === "Codex"
        ? `# ~/.codex/config.toml (use the absolute path of your clone)\n[mcp_servers.kibble]\ncommand = "node"\nargs = ["/path/to/kibble/packages/kibble-mcp/dist/index.js"]`
        : `node packages/kibble-mcp/dist/index.js   # an MCP server over stdio`;
  const say = `adopt a Kibble pet called Pebble and talk to it`;
  return (
    <div className="jd-install">
      <ol className="jd-steps">
        <li>
          <span className="jd-steps__n" aria-hidden="true">1</span>
          <div className="jd-steps__body">
            <b>Clone and build</b>
            <span className="small muted">Needs Node 22 or newer and pnpm 12 or newer; the install pulls the whole repository.</span>
            <Code text={build} label="the build commands" />
          </div>
        </li>
        <li>
          <span className="jd-steps__n" aria-hidden="true">2</span>
          <div className="jd-steps__body">
            <b>Add it to your client</b>
            <div className="jd-tabs" role="group" aria-label="MCP client">
              {CLIENTS.map((c) => (
                <button key={c} type="button" aria-pressed={client === c} className="jd-tab" onClick={() => setClient(c)}>{c}</button>
              ))}
            </div>
            <div><Code text={add} label={`the ${client} setup`} /></div>
          </div>
        </li>
        <li>
          <span className="jd-steps__n" aria-hidden="true">3</span>
          <div className="jd-steps__body">
            <b>Say it</b>
            <span className="small muted">Pass a single-use code from the README as <code className="jd-inline">code</code>, or set <code className="jd-inline">KIBBLE_ADOPT_CODE</code> first.</span>
            <Code text={say} label="the prompt" />
          </div>
        </li>
      </ol>
      <div className="row" style={{ gap: 8 }}>
        <a className="kb-btn kb-btn--secondary kb-btn--sm" href={`${repo}/tree/main/packages/kibble-mcp`}>kibble-mcp on GitHub</a>
        <a className="kb-btn kb-btn--secondary kb-btn--sm" href={`${repo}/tree/main/packages/kibble-kit`}>kibble-kit, the verifier library</a>
      </div>
    </div>
  );
}
