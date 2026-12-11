# When telar or guild fails

What to do when the installation itself, not the work, is broken: the host is down, a release breaks a protocol, or a gate blocks every outcome. The roles and the rules come from [ADR 0116](../adr/0116-the-maintainer-keeps-the-installation-running-and-the-chief-of-staff-keeps-the-work-moving.md).

<a id="prerequisites"></a>

## What it assumes

- A team [configuration](../learn/configuration-and-seating.md) that seats a `maintainer` (a manual role, [ADR 0085](../adr/0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md)).
- `telar` on your `PATH`, and the version the installation ran before the failure.

## 1. Decide whose it is

| The cause is                                                                | Who acts                          |
| --------------------------------------------------------------------------- | --------------------------------- |
| The work: a wrong design, a failing reading, a stuck outcome                | The lead, then the chief of staff |
| The installation: the host, a telar or guild release, an account, a machine | The maintainer                    |

The chief of staff tells the maintainer on the trail what failed and shows the evidence: the command and its output.

## 2. Restore: roll back

Roll back to the last release that worked, without asking, and record what you did.

```sh
telar upgrade <previous-telar-version>
```

For guild, pin the previous guild import in the team configuration, then:

```sh
telar update
```

If the previous guild release needs an older telar, roll telar back first. Then check that the host runs and that the stuck outcome moves:

```sh
telar status
```

## 3. If it is still broken: manual mode

The maintainer fixes the repo outside the installation, with ordinary coding sessions, under the same rules as any outcome: a PR, CI, a verifier's proof written from the failure, and a cold review.

- Tell the chief of staff first. While manual mode lasts, the chief of staff starts no outcome that touches that repo.
- Tell the User in one line what is broken and what you are doing.
- Release the fix the usual way and install it with `telar upgrade` or `telar update`.

## 4. Close the incident

Once the installation runs again, the chief of staff opens an outcome for the cause. Its done-when names a scenario that reproduces the failure, and it records which versions run now. The outcome closes when that scenario passes on a release the installation runs.
