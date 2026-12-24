# Reps

Keep your coding and architecture skills sharp while AI writes more of your code. Reps opens a git repo on your machine and will turn its real history into short exercises.

**Status:** early. You can open repos, see their architecture on a map, draw it from memory, step through the main flows, read the code behind each part, pick a commit and get a design brief for it. After the brief you can reveal the real change. Answering and critique come next.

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

- Everything about you is in `~/.reps`.
- Facts about a repo go in its `.reps` folder, which is created only when you click **Analyze this repo**. Git ignores the folder until you delete `.reps/.gitignore` to share it. Reps writes nothing else to your repos.
- Analyzing runs locally, without AI. It reads the latest commit, not uncommitted changes. The **Code dependencies** view follows imports in TypeScript, JavaScript and Go.
- Asking for an architecture map sends key docs, file names, manifests and the start of likely entry points to Claude. Reps shows the rough size first, checks that every file the answer cites exists, and marks parts whose code has changed since. It never redraws the map by itself.
- Asking for a brief sends that commit's message and diff to Claude. In both cases Reps leaves out lockfiles and files that look like secrets, and redacts common key formats, but it can't catch everything.
- Reps runs your installed Claude Code without API keys, and refuses to run unless it is using a subscription login.
- The server only listens on `127.0.0.1`, and every API request needs a random token that changes on each start.

## Roadmap

- [x] `reps .` launcher and recent projects
- [x] Commit picker and Claude Code adapter, using your existing subscription login
- [x] Repo facts and code dependencies
- [x] Architecture map with flows, drawn from the repo's docs and code
- [ ] Turn architecture drift into exercises
- [ ] **Predict first:** design a change yourself, then compare it with the real commit
- [ ] **Rebuild it:** rewrite a blanked-out function until the tests pass
- [ ] Onboarding mode for new developers
- [ ] Skill map and "Open with Reps" in Windows Explorer
- [ ] Codex, Grok and optional OpenRouter support

## Develop

```sh
npm run dev        # rebuild the UI on change
npm run typecheck
npm test
```

Node runs the TypeScript server directly, so there is no server build step. After changing server code, run `reps --stop` and start it again.
