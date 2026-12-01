# Changelog

## [0.5.0](https://github.com/aitoroses/telar-guild/compare/v0.4.0...v0.5.0) (2026-12-01)


### Features

* pin telar 0.7.0, standing states, bb tree/titles/stop, health bypass, runner surfaces, skill cleanup ([e6f7d0e](https://github.com/aitoroses/telar-guild/commit/e6f7d0ebb7db01698cb38221398ffd182f14c0d2))
* pin telar 0.7.0, standing states, bb tree/titles/stop, health bypass, runner surfaces, skill cleanup ([ff2f93b](https://github.com/aitoroses/telar-guild/commit/ff2f93b7daf2fc87c726fcbf8d7b3402b22e549b))
* pin telar 0.8.0, adopt auto-adopt flow, and test v0.4-&gt;v0.5 drain refusal ([a09c7ca](https://github.com/aitoroses/telar-guild/commit/a09c7cafb41c9661b9e8c6c46443fc16b025bbe2))
* **protocols:** bind architect per project and move strong judgment rung to reviewer ([35f2bb1](https://github.com/aitoroses/telar-guild/commit/35f2bb1e569629c4ba6d3b1824c3baa4e0c07048))
* **protocols:** bind architect per project and move strong judgment rung to reviewer ([2b6f156](https://github.com/aitoroses/telar-guild/commit/2b6f1569330fde18ed109392e939061d23bde741))


### Bug Fixes

* **world:** derive GuildRunnerId and GuildSeating from GUILD_RUNNERS ([cfe1dce](https://github.com/aitoroses/telar-guild/commit/cfe1dce10a71ee8549f6e7cde42db7b279059bb2))

## [0.4.0](https://github.com/aitoroses/telar-guild/compare/v0.3.0...v0.4.0) (2026-12-01)


### Features

* **bb-runner:** auto-create bb project when options.project is unset ([e62bb93](https://github.com/aitoroses/telar-guild/commit/e62bb930275cf7789aea080b86bfd883ee893e9c))
* **bb-runner:** auto-create bb project when options.project is unset ([690309b](https://github.com/aitoroses/telar-guild/commit/690309b0a054d3402be0eb203afa0d3423726f3b))
* **outcome:** released waits for the merge GitHub reports ([56cd165](https://github.com/aitoroses/telar-guild/commit/56cd16550bded4b32b19b566d6b447331e650500))
* **outcome:** released waits for the merge GitHub reports ([7be9d5b](https://github.com/aitoroses/telar-guild/commit/7be9d5ba3aacdd3f6bf053a08a34eebdd14d1376))
* **runner:** each seat works in its own workspace ([332decc](https://github.com/aitoroses/telar-guild/commit/332deccc9052bf8a66828ad84c140c8d0f13733f))
* **runner:** each seat works in its own workspace ([b2abdb8](https://github.com/aitoroses/telar-guild/commit/b2abdb81838e02def2ae8861becb9c2d94d9b1f4))
* **scenarios:** stream full 88-scenario pack on telar 0.5.0 and drop guildTelarTest ([196670e](https://github.com/aitoroses/telar-guild/commit/196670ec2b4549a248cff699b87d4df86ba67f74))


### Bug Fixes

* **config:** classify git+ssh and ssh+git GitHub remotes ([d7fb93d](https://github.com/aitoroses/telar-guild/commit/d7fb93d5338b1fc898a990bc7815d438175cff85))
* **config:** classify GitHub repos by github.com host ([db3062e](https://github.com/aitoroses/telar-guild/commit/db3062eef1ca4184f3bda9163eed831e486e5b92))
* **config:** separate GitHub host detection from owner/name parsing ([a61a7ed](https://github.com/aitoroses/telar-guild/commit/a61a7ed3c8b1cdb8ccf9f8f5c7d2fa4d94ffb95f))
* **runner:** close seats after project drop and guard cross-project repo ids ([016ab22](https://github.com/aitoroses/telar-guild/commit/016ab228762167b3093f3b83c92247e722aa3413))
* **runner:** seat threads never wake their parent ([651c133](https://github.com/aitoroses/telar-guild/commit/651c13319c4741ed46b1bfd5af31a5d19c51c1ec))
* **runner:** seat threads never wake their parent ([2118525](https://github.com/aitoroses/telar-guild/commit/2118525554343fce38a6a3e2ac550dc8cb04e612))
* **scripts:** require slash path in check-personal scp skip and add tests ([52e1dda](https://github.com/aitoroses/telar-guild/commit/52e1dda8ed55e964b20c3696176451575a03fc24))

## [0.3.0](https://github.com/aitoroses/telar-guild/compare/v0.2.1...v0.3.0) (2026-12-01)


### Features

* **config:** drop ciAccess and secretRef, pin telar 0.2.0, and split escalation ([e6cddb0](https://github.com/aitoroses/telar-guild/commit/e6cddb0560e9969faedaa94885a45679264537c4))
* **config:** drop ciAccess, accounts[].secretRef, and guide token section ([c11ff85](https://github.com/aitoroses/telar-guild/commit/c11ff85a5d952a5e1be51e58a19496a61c4225dd))
* **protocols:** pin telar 0.2.0, split escalation protocol, and verify step 7 upgrade ([773c855](https://github.com/aitoroses/telar-guild/commit/773c855220ffc7409e734fd4912338b36c2d1823))


### Bug Fixes

* **build:** bundle via telar/build, check telar build, and resolve previous tag in release verify ([5a6cffd](https://github.com/aitoroses/telar-guild/commit/5a6cffd76ce10f7d9b4f4bfbd283d29a913b5479))
* **docs:** pin guide Step 2 import with release-please and verify it ([8c8108b](https://github.com/aitoroses/telar-guild/commit/8c8108b2547d8487a664fdae21da5b1b1b5d801b))

## [0.2.1](https://github.com/aitoroses/telar-guild/compare/v0.2.0...v0.2.1) (2026-12-01)


### Bug Fixes

* **docs:** drop user runner workaround and keep upgrade check for telar[#306](https://github.com/aitoroses/telar-guild/issues/306) ([a28e732](https://github.com/aitoroses/telar-guild/commit/a28e73200f63d6d9b27d26bac27e0fac29a64adf))
* **docs:** verify newcomer guide and upgrade steps against the release ([efbff9c](https://github.com/aitoroses/telar-guild/commit/efbff9c891f9c396ea92ee900a34a5cbaf41228b))
* **docs:** verify newcomer guide and upgrade steps against the release ([1a35279](https://github.com/aitoroses/telar-guild/commit/1a3527965fd71e3a67085cbfce4899b957eeeae2))
* **docs:** verify step 7 upgrade from guide setup and drop unreleased error ([d00204c](https://github.com/aitoroses/telar-guild/commit/d00204ca3d376147b4a19bd94d10a24d66619e9b))

## [0.2.0](https://github.com/aitoroses/telar-guild/compare/v0.1.0...v0.2.0) (2026-12-01)


### Features

* **outcome:** the architect designs, the lead says go, one reviewer reads ([ce492a9](https://github.com/aitoroses/telar-guild/commit/ce492a985ded7a0fdcf0ec8d896ee34ff90fc11f))
* **outcome:** the architect designs, the lead says go, one reviewer reads ([15ccd5d](https://github.com/aitoroses/telar-guild/commit/15ccd5d2b4e6c2e7921153d9a699922d38ef0028))

## 0.1.0 (2026-12-01)


### Miscellaneous Chores

* release 0.1.0 ([de673c3](https://github.com/aitoroses/telar-guild/commit/de673c361fa1f8c7fb3b81d85cab13e97ab0c33b))
