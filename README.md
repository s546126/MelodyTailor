# MelodyTailor · Two messages, two original WAV takes

![tag:innovationlab](https://img.shields.io/badge/innovationlab-3D8BD3)
![tag:hackathon](https://img.shields.io/badge/hackathon-5F43F1)

A video editor has a 20-second winter travel cut. The director likes the first two phrases but wants more lift after the cut. The agent chooses original phrases, arranges the transitions, and renders a stereo WAV. A follow-up can change just the second half. The conversation is the control surface.

## Feature highlights

* **One-click preview.** Press **Play the winter cue**. Phrase cards, a waveform, and audio appear together. The mix is generated in the browser. Nothing is uploaded.
* **Guided tailor.** **Brighten the second half** keeps the opening and lifts the back half. Both takes stay available to replay and download.
* **Plain-language control.** Scene chips, a length from 10 to 60 seconds, or one sentence in English or Chinese. A bad length or a song link keeps the current cue and says what to change.
* **Playback that recovers.** The page unlocks audio on the click, falls back from Web Audio to an audio element, and offers the WAV when this browser cannot play it. Rapid scene changes keep the latest choice.

## Try the studio

From the repository root, with Node.js 22.12 or newer:

```sh
node studio/serve.mjs
```

Open the printed local address. `npm start` runs the same server.

1. Press **Play the winter cue**. On a narrow screen the play, time, and download controls stay along the bottom. The phrase under the playhead is marked Now.
2. Press **Brighten the second half**. Take 2 keeps the first 10 seconds. Choose **Take 1** in the list to hear the opening again.
3. Press **Download take 2**. The file is a stereo 32 kHz, 16-bit PCM WAV.
4. Enter `9` under Exact seconds. The current cue stays, and the page asks for one whole number from 10 to 60.
5. Try Travel, Home, Ocean, or Night, or paste `30s Christmas road trip, warm intro, lively middle, fade out`.

```sh
npm test
npm run build
```

`npm test` runs the composer tests and the studio state tests. `npm run build` checks that the default 20-second cue is 2,560,044 bytes and that a second-half edit leaves the opening PCM unchanged.

The Agentverse source zip is only the agent bundle. This browser studio ships in the GitHub repository and is not part of that zip.

Run the [standalone agent](https://github.com/s546126/MelodyTailor) locally to try both takes in the chat contract. The signed test below uses a local storage fixture. It does not require a live Agentverse account.

## Run the signed local test

Use Python 3.12 and Node.js 22.12 or newer. From the root of the standalone source bundle:

```sh
cd agents/melody-tailor
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
node --test --test-concurrency=1 compose.test.mjs
python -m unittest -v
python wire_demo.py --out received
```

Choose a new output directory on each run. Compare the two WAVs around 0:10. Each is 20.0 seconds, 2,560,044 bytes, 32 kHz, two channels, 16-bit PCM. All samples before 0:10 must match, then the arrangement must change. The browser studio plays this same renderer, so those bytes are the preview as well.

The acceptance runner creates fresh identities and signs messages and acknowledgements in both directions. It enters the Fetch SDK ASGI `/submit` handler in process, including signature verification and dispatch to the registered ACP callback. A local context connects the two sides. The real SDK storage client uses HTTP against a temporary loopback fixture that checks the granted identity's signed attestation. The test checks SHA-256, WAV size, denial to another identity, re-download, duplicate delivery, and simulated expiry. No mailbox registration, external audio upload, public address or keys are needed. Agentverse Storage, discovery and ASI:One rendering still need live acceptance.

For a custom brief, use the simple local runner. It prints local file URLs.

```sh
python demo.py "20s warm winter video" "Keep the first two phrases and make the second half brighter" "Download take 1"
```

## Conversation contract

* Request one 10–60 second duration, in whole seconds, with a scene or mood. The default is 20 seconds. The rule-based Node tool searches paths through a 20-phrase original library, scoring energy, transitions, repeated motifs and the final cadence. English and Chinese briefs are supported. No remote music API, vocals or uploaded songs.
* Use the same sender and session. The 20-second cue has four two-bar phrases. Locking two and changing the back half keeps the opening notes, rhythm, tempo and PCM. A longer half edit locks every phrase before halfway. A ten-second cue has only two phrases, so lock just the first.
* In the same session, ask for `Download take 1`, `Download take 2` or `resend WAV`. This returns the existing resource without rendering or uploading. Up to four versions of the current cue are retrievable for 30 minutes each. A fresh brief starts a new sequence. A restart, explicit session end or 30 minutes without a new take clears editing context. State is in memory, limited to 512 sessions and 512 replay entries, pruned on access. Duplicate IDs replay the cached response without running the composer. On reset or end only the acknowledgement remains for old IDs.
* A single worker serializes composition. Only generated audio is uploaded. Each resource includes a filename, byte count, digest and MIME type. Agentverse Storage is asked to grant only the requesting agent read access for the lifetime of the asset (one hour). Session cleanup cannot revoke assets already delivered to a recipient. The chat service processes the messages. No plaintext prompt or WAV is retained by the composer. Do not supply sensitive information.

## Run your own Agentverse instance

1. Use the standalone repository. To build a source archive, run `python3 agents/melody-tailor/package.py /tmp/MelodyTailor-Agent.zip` from the repository root. Choose a fresh output path.
2. Use a dedicated [Agentverse](https://agentverse.ai/) project and a host running both runtimes. Configure a durable random `MELODY_AGENT_SEED` and storage-capable `AGENTVERSE_API_KEY` in the host's secret manager. Set strict storage/hosting limits. Do not paste secrets into chat, a public README, or a shell command. Confirm all public registration and potential charges before starting.
3. In the agent directory start `python agent.py` with `MELODY_INSPECTOR=1` only for initial local onboarding. Open the local inspector URL printed by the SDK. Choose **Connect → Mailbox**. Confirm Agentverse shows the mailbox online, the ACP manifest and the correct agent identity. Do not fund a wallet or change network automatically if registration reports a funds problem. Disable the inspector after setup. Follow the [official ACP guide](https://innovationlab.fetch.ai/resources/docs/examples/chat-protocol/asi-compatible-uagents).
4. In **Agent Profile** use the name MelodyTailor, a unique handle, the two badges from AGENT.md and the use case “original instrumental WAVs for short videos with precise second-half revisions”. Record the verified public address, profile link and approved source URL here. Use **Chat with Agent** for a first smoke test. Then independently search for the agent in [ASI:One](https://asi1.ai/) from a separate tester account. A direct link alone does not prove search discovery.
5. Type the prompts below in the same chat. Check that both attachments can be opened or downloaded with no separate application frontend. Download both and compare the PCM as in the local run. A printed URI, an inaccessible resource, or an external webpage alone is insufficient evidence. Record any client limitations, 60-second upload performance, permission denial and real expiry. Do not claim native playback without seeing it.
6. For the recording, show discovery, the first brief, two versions, the unchanged first ten seconds and a re-download. Follow the [Merry Shipmas Fetch.ai Hackpack](https://innovationlab.fetch.ai/events/hackathons/merry-shipmas-2026-a-christmas-hackathon-by-nerdconf-x-fetch-ai/hackpack) for the relevant regional submission agent. No submission, challenge switch or registration is automated here.

## Copy into one ASI:One conversation

```text
20s warm winter video
Keep the first two phrases and make the second half brighter
Download take 1
```

## Merry Shipmas acceptance

The [challenge checklist](https://app.merryshipmas.com/ms/challenges) calls for a real job under 20 seconds. The local acceptance runner times each signed request up to the verified download. Its loopback timings exclude marketplace discovery, ASI:One, public storage and mailbox latency. The handler budgets 15 seconds from receipt for queueing and composition, leaving room for delivery. An SDK upload already underway may finish after timeout and expire at the store. A timeout message never qualifies as a successful job.

For a **live** test, start a clean ASI:One conversation as a different user. Search by name and confirm the verified profile address, then try the direct link `https://asi1.ai/ai/<handle>`. Send the three lines above one at a time. Record elapsed time per job from Send until a usable attachment appears, excluding user think time. Download the exact two WAVs from that conversation and check them offline:

```sh
python wire_demo.py --verify first.wav revised.wav
```

This checks duration, sample format, the unchanged first two phrases, and the changed second half for the 20-second example. Also listen to both and verify that re-downloading take 1 returns the first file. Use a clean demo chat without personal information. Public chat access does not guarantee access to recipient-restricted audio. Show the actual download or playback in the recording.

### Optional event counter

The [organizer's Fetch starter](https://github.com/nerdconf/shipmas-starter/tree/main/fetch-agent) specifies signed text turns and a project-specific HMAC. Our local implementation in `fetch_users_ping.py` is off by default. Only enable it on the event instance after approval, checking the project in **Connect your app**, and disclosing counting to users. Supply the event-issued `MS_PROJECT_ID` and `MS_INGEST_KEY` through the server secret manager and set `MELODY_SHIPMAS=1`. Never reuse another project's key. The slug alone does not establish the event's project ID.

Only a new signed, non-empty text turn qualifies. Control-only messages, unsupported attachments and cached retransmissions are skipped. Per-turn counts include text requests for a prior file. The organizer deduplicates users by a project-specific pseudonym derived from the signed sender. No prompt, address, session, asset ID or audio goes to the counter. The key stays in the HTTPS authentication header. The sender may identify a gateway rather than one person. Check a real returning user and a second distinct user in the event dashboard before relying on the count. Never invent identities or send synthetic traffic to a live counter. Tests use a mocked transport and the offline runners omit the counter entirely.

### Before changing the challenge

* Keep the current project. Record its public link, tester URL, version history, feedback given/received, linked changes and selected Power-Ups. Verify those again after any approved switch. Do not assume that feedback transfers. The event requires two reviews given, two received and one shipped improvement linked to feedback.
* In Merry Shipmas, verify the Agentverse profile URL and resolved `agent1q…` address. Supply the direct ASI:One agent link, the one-line first prompt, a timed real interaction and the event counter. Check the challenge-specific form when accessible. Disclose the existing web studio and original phrase engine as the starting point.
* The [Fetch submission instructions](https://docs.google.com/document/d/1FVEkc9NBQde2-4w55zIlTqDg0-zdnoH046MsSNyUeIc/edit?usp=sharing) also ask for team details, a write-up, demo video, public repository, Agentverse profiles and an ASI:One shared conversation. The shared demo conversation and direct agent link serve different purposes. Confirm the correct region with the organizer before any submission.
* The Agentverse source zip allowlist consists of two README copies, the agent profile, Python runner, counter, local demos, tests, packaging script, dependency pins, ignore rules, Node composer and renderer, and the two original music engine files. The GitHub repository also contains `studio/` for the browser preview. No accounts, history, personal data, keys, user messages, recordings, or unrelated apps belong in either place.
