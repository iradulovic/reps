# Reps

Keep your coding and architecture skills sharp while AI writes more of your code. Reps opens a git repo on your machine and will turn its real history into short exercises.

**Status:** early. You can open repos, pick a commit and get a design brief for it. Answering and comparing come next.

## Install

Needs [Node.js 24+](https://nodejs.org) and git. Briefs also need [Claude Code](https://code.claude.com/docs) signed in with a Claude subscription.

```sh
git clone https://github.com/iradulovic/reps.git
cd reps
npm install
npm run build
npm link
```

## Use

```sh
reps .            # open the repo you're in
reps path/to/repo # open another repo, from any folder or file inside it
reps              # show recent projects
reps --stop       # stop the background server
```

Reps starts one background server and opens your browser. The server stops 10 minutes after the last tab closes.

## Your data

- Everything Reps stores is in `~/.reps`. It never writes to the repos you open.
- Asking for a brief sends that commit's message and diff to Claude. Reps leaves out lockfiles and files that look like secrets, and redacts common key formats, but it can't catch everything.
- Reps runs your installed Claude Code without API keys, and refuses to run unless it is using a subscription login.
- The server only listens on `127.0.0.1`, and every API request needs a random token that changes on each start.

## Roadmap

- [x] `reps .` launcher and recent projects
- [x] Commit picker and Claude Code adapter, using your existing subscription login
- [ ] **Predict first:** design a change yourself, then compare it with the real commit
- [ ] **Rebuild it:** rewrite a blanked-out function until the tests pass
- [ ] Skill map and "Open with Reps" in Windows Explorer
- [ ] Codex, Grok and optional OpenRouter support

## Develop

```sh
npm run dev        # rebuild the UI on change
npm run typecheck
npm test
```

Node runs the TypeScript server directly, so there is no server build step. After changing server code, run `reps --stop` and start it again.
