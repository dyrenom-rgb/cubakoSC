# Security

Only the newest release gets fixes.

## Reporting a problem

Please report privately: on the project page, open **Security**, then **Report a vulnerability**. Do not open a public
issue for it. Say what you did, what happened and which version you use. This is a one-person project, so an answer can
take some days.

## How cubakoSC is protected

- Its windows run in a sandbox without access to files or Windows, and can only ask for a fixed list of actions.
- Requests to the internet are blocked, and pages cannot navigate elsewhere.
- It never asks for administrator rights.
- The released program cannot be run as a general script host, and checks that its own code was not changed.
- It has no automatic updates. New versions come only from this project's Releases page.

Releases are **not signed** yet, so compare the SHA-256 code of a download with `SHA256SUMS.txt` in the release.
