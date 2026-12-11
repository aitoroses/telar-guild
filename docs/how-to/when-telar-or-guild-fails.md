# When telar or guild fails

What to do when the installation itself, not the work, is broken: the host is down, a release breaks a protocol, or a gate blocks every outcome. The roles and the rules come from [ADR 0116](../adr/0116-the-chief-of-staff-escalates-a-broken-installation-to-the-user.md).

<a id="prerequisites"></a>

## What it assumes

- A checked team [configuration](../learn/configuration-and-seating.md).
- `telar` on your `PATH`, and the version the installation ran before the failure.

## 1. Decide whose it is

| The cause is                                                                | Who acts                            |
| --------------------------------------------------------------------------- | ----------------------------------- |
| The work: a wrong design, a failing reading, a stuck outcome                | The lead, then the chief of staff   |
| The installation: the host, a telar or guild release, an account, a machine | The User, or whoever the User sends |

The chief of staff escalates it to the User with what failed and the evidence: the command and its output.

## 2. Restore: roll back

Roll back to the last release that worked, and record what you did. A rollback needs no further approval.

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

Fix the repo outside the installation, with ordinary coding sessions, under the same rules as any outcome: a PR, CI, a verifier's proof written from the failure, and a cold review.

- Tell the chief of staff first. While manual mode lasts, the chief of staff starts no outcome that touches that repo.
- Release the fix the usual way and install it with `telar upgrade` or `telar update`.

## 4. Close the incident

Once the installation runs again, the chief of staff opens an outcome for the cause. Its done-when names a scenario that reproduces the failure, and it records which versions run now. The outcome closes when that scenario passes on a release the installation runs.
