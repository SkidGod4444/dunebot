# Code signing policy

> **Status:** Windows downloads are not signed yet. This page takes effect from the first release
> SignPath Foundation signs. Until then, Windows' SmartScreen may warn when Dune Bot first runs.

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

## What is signed

The Windows download's own programs, each built in this repository's GitHub Actions release
workflow (`.github/workflows/release.yml`) from the tagged source:

- `Dunebot.exe` (the app)
- `resources/core/dunebot-core.exe` (Dune Bot's core)
- `resources/codemax/codemax.exe` (the bundled agent runner, when the release includes it)

Electron's own libraries ship as Electron publishes them, unsigned by this project. The macOS
download is signed with the maintainer's Apple Developer ID and notarized by Apple. Linux downloads
come with a SHA-256 checksum next to each file, like every download.

## Team

| Role | Who |
| --- | --- |
| Committers and reviewers | [SkidGod4444](https://github.com/SkidGod4444) |
| Approvers (each signing request) | [SkidGod4444](https://github.com/SkidGod4444) |

Every release is approved by hand in SignPath before anything is signed.

## Privacy

Dune Bot sends data only where the README's "What goes out" section says
([Your data](../README.md#your-data)). For example:

- What you ask goes to the agent you picked, and from there to its provider.
- Speech goes to a voice service only after you save a key for one.
- Bots, connected accounts and the phone link carry what you set them up for.

Signing changes none of this: SignPath receives the release's program files to sign, and nothing
from the people who run them.

---

## Setting it up (maintainer)

The release workflow already holds the signing steps. They run only once the two settings in
step 4 exist, so tagging a release before then still works, unsigned.

1. **Apply** at [signpath.org](https://signpath.org) for free open-source signing. Turn on
   multi-factor sign-in for GitHub and for SignPath first; their terms require both.
2. **Ask SignPath, when applying,** about these three files:
   - `Dunebot.exe` is Electron's program, renamed and given Dune Bot's icon and details by the build.
   - The `.node` addon is a Windows DLL, but not in their list of signable file types. It's left out
     for now.
   - `codemax.exe` is built from the maintainer's other repository, SkidGod4444/codemax-cli.
3. **Set up SignPath**, once accepted:
   - Project slug `dunebot`.
   - Add the predefined "GitHub.com" trusted build system and link it to the project.
   - Artifact configuration slug `windows`, holding [`.signpath/windows.xml`](../.signpath/windows.xml).
   - Signing policy slug `release-signing`.
   - A CI user that may submit requests, and its API token.
4. **In this repository's settings** (Secrets and variables › Actions):
   - Secret `SIGNPATH_API_TOKEN`: that token.
   - Variable `SIGNPATH_ORGANIZATION_ID`: the organization's ID from SignPath.
5. **Release as usual** (push the tag). The Windows job uploads the packaged folder, then waits up
   to 4 hours for you to approve the request in SignPath. It then:
   - checks each program is signed by SignPath Foundation
   - runs the signed app's self-check
   - zips the folder again and attaches it

   An approval later than 4 hours: re-run the job.
6. **Point to this page** from the README's download table, and drop the SmartScreen note there.
