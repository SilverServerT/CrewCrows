# CrewCrows: security on one page

For crew members and anyone who wants to know how CrewCrows treats their safety.
Last checked: 25 December 2026.

## The idea

CrewCrows is made for a small group of people who know each other. The invite is the
key: whoever has it can come in. Everything that comes from someone else, a message, a
room setting or an AI answer, is treated as untrusted until you say yes.

## What must stay safe, and from whom

| What | From whom | How |
| --- | --- | --- |
| Your crew's calls and chat | People without an invite | Every crew has its own random room and password. If they leak, the owner can replace both with one button; the old invite then stops reaching the crew. |
| Your mic and camera | The call page and others in the room | You join with your camera off and your mic muted. The call page gets a device only while you have it on in Crew. |
| Your screen | The call page and others in the room | Sharing starts only after you click, and only after you choose what to show. |
| Your files | Crewmates and AI agents | Crew itself gives agents no access to your files; a tool server or OpenCode you connect may have it. Claude Code reads only the one folder you pick, and files that usually hold passwords or keys are refused. Claude Code and OpenCode answer only you. |
| Your computer | Crewmates and AI agents | Requests from others get no tools unless you allow it per connection. Crew shows you the full command and asks before it starts a tool program. |
| Your AI accounts and keys | Crewmates | Keys stay on your device and are never part of an invite. Requests from others get no extra tools unless you allow it per connection. Claude Code and OpenCode answer only you. |

## Where your data goes

- There is no CrewCrows server, no account and no tracking.
- Crews, chat history and settings are stored on your device. Your crewmates keep
  their own copy of the chat, also of rooms they don't have open.
- Calls and chat run through VDO.Ninja. Updates and some artwork come from GitHub.
- An AI service you connect yourself receives what you, or people you share it with, ask it.

## What we ask of you

- Send invites privately. If one leaks, use **Server settings → Rotate room key & pass**
  and send everyone a new one.
- Invite only people you trust. In a call they may be able to see your internet (IP)
  address, and what they have read or saved can't be taken back.
- Think before you let the room use a tool server: others can then use its tools with your
  saved key.
- Download CrewCrows only from its GitHub releases page, and keep it up to date.

## How we check

Security rules have automatic tests, including attempts to break them, and calls and
sharing are tested with two copies of the app at once. Most testing is on Linux; Windows
gets less. The last security review was in December 2026. A review lowers the risk, but
no app is ever completely safe.

Found a problem? Tell the owner privately, not in a public issue or chat.
