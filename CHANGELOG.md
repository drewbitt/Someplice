# Changelog

## [0.8.0](https://github.com/drewbitt/Someplice/compare/v0.7.0...v0.8.0) (2026-12-31)


### Features

* add tomorrow drafts, OpenAPI v1 refinements, and upgraded Raycast/Alfred companions ([#355](https://github.com/drewbitt/Someplice/issues/355)) ([f01f25f](https://github.com/drewbitt/Someplice/commit/f01f25f123d0aa266026c0f316ecfff7beef3907))
* expand API v1, add agent discovery, JSON export, and Raycast/Alfred companions ([#351](https://github.com/drewbitt/Someplice/issues/351)) ([8e5d2dc](https://github.com/drewbitt/Someplice/commit/8e5d2dc7f8b03f35b29e29b95ec3dfb29c1ff02a))
* redesign Today, Focus, Goals, and Journey layouts and UX ([#361](https://github.com/drewbitt/Someplice/issues/361)) ([8ca5668](https://github.com/drewbitt/Someplice/commit/8ca5668de2a35c31a03c4595ba45e40052c2156f))


### Bug Fixes

* pre-0.8 hardening, query fixes, UI/a11y polish, and companion fixes ([#360](https://github.com/drewbitt/Someplice/issues/360)) ([18ea749](https://github.com/drewbitt/Someplice/commit/18ea749f87dc77e325d2e8f0e0f92d2fae1f38b6))
* refine post-[#361](https://github.com/drewbitt/Someplice/issues/361) UX, backend hardening, Svelte 5 modernization, and companion fixes ([#362](https://github.com/drewbitt/Someplice/issues/362)) ([dc81b91](https://github.com/drewbitt/Someplice/commit/dc81b9149a909c320a78b3019fa0d45ba443db89))

## [0.7.0](https://github.com/drewbitt/Someplice/compare/v0.6.2...v0.7.0) (2026-12-27)


### chore

* release 0.7.0 ([166bdfb](https://github.com/drewbitt/Someplice/commit/166bdfb9a3f4dbffe4793b3518bfda3f963c0e19))


### Performance Improvements

* squash schema, preload Today SSR state, and polish modals and contrast ([#347](https://github.com/drewbitt/Someplice/issues/347)) ([a03226a](https://github.com/drewbitt/Someplice/commit/a03226a48dae008bef2ef08a2a7180ac61737466))

## [0.6.2](https://github.com/drewbitt/Someplice/compare/v0.6.1...v0.6.2) (2026-12-27)


### Bug Fixes

* **ui:** polish mobile layout, goal color contrast, and modal focus ([#345](https://github.com/drewbitt/Someplice/issues/345)) ([5faff63](https://github.com/drewbitt/Someplice/commit/5faff637fa7decd0cf34925106947b1860c61887))

## [0.6.1](https://github.com/drewbitt/Someplice/compare/v0.6.0...v0.6.1) (2026-12-27)


### Performance Improvements

* eliminate N+1 goal queries, bound journey union, and memoize request day settings ([#340](https://github.com/drewbitt/Someplice/issues/340)) ([670b359](https://github.com/drewbitt/Someplice/commit/670b35954a690d9573a8bfa58f387ab80a9a1bdd))

## [0.6.0](https://github.com/drewbitt/Someplice/compare/v0.5.2...v0.6.0) (2026-12-27)


### Features

* add configurable day-start hour rollover ([#338](https://github.com/drewbitt/Someplice/issues/338)) ([85d50db](https://github.com/drewbitt/Someplice/commit/85d50db1df88cfb2fef7d20d641b447cb17d5520))

## [0.5.2](https://github.com/drewbitt/Someplice/compare/v0.5.1...v0.5.2) (2026-12-27)


### Bug Fixes

* **ui:** fix settings section padding and borders and show app version ([#335](https://github.com/drewbitt/Someplice/issues/335)) ([dc61d55](https://github.com/drewbitt/Someplice/commit/dc61d555ffa1cef9e45558240244d2e7b823b462))

## [0.5.1](https://github.com/drewbitt/Someplice/compare/v0.5.0...v0.5.1) (2026-12-27)


### Bug Fixes

* **ui:** fix dark-mode priority pill borders, mobile focus bar wrap, and settings form cleanup ([#334](https://github.com/drewbitt/Someplice/issues/334)) ([c0c93f8](https://github.com/drewbitt/Someplice/commit/c0c93f88e81384b431f5594d593ccf760eb1386c))
* **ui:** polish forms, theme tooltip, priority modal, journey outcomes, and break popover ([#332](https://github.com/drewbitt/Someplice/issues/332)) ([ade12fb](https://github.com/drewbitt/Someplice/commit/ade12fb6fd98e16c46145d8290e4908f18dfe1e7))

## [0.5.0](https://github.com/drewbitt/Someplice/compare/v0.4.5...v0.5.0) (2026-12-27)


### Features

* **api:** add v1 priorities, outcomes, and journey endpoints with x-scopes ([#331](https://github.com/drewbitt/Someplice/issues/331)) ([ed3f8ee](https://github.com/drewbitt/Someplice/commit/ed3f8ee543920ef92084ff62886b3326ef62ada4))


### Bug Fixes

* **auth:** log sanitized OIDC errors and honor login next redirect ([#329](https://github.com/drewbitt/Someplice/issues/329)) ([7b29c70](https://github.com/drewbitt/Someplice/commit/7b29c7094a4a020d3077389601d80096fa4b01c4))

## [0.4.5](https://github.com/drewbitt/Someplice/compare/v0.4.4...v0.4.5) (2026-12-27)


### Bug Fixes

* **auth:** protect root route and clean login UI ([#327](https://github.com/drewbitt/Someplice/issues/327)) ([cb98469](https://github.com/drewbitt/Someplice/commit/cb984691b17d3a02271aaaa949b983d7a121ff43))

## [0.4.4](https://github.com/drewbitt/Someplice/compare/v0.4.3...v0.4.4) (2026-12-26)


### Bug Fixes

* **auth:** hydrate profile and group claims from UserInfo ([#325](https://github.com/drewbitt/Someplice/issues/325)) ([18c450d](https://github.com/drewbitt/Someplice/commit/18c450d1c8f7e7ae97ea701773528d76ddbd1d86))

## [0.4.3](https://github.com/drewbitt/Someplice/compare/v0.4.2...v0.4.3) (2026-12-26)


### Bug Fixes

* **auth:** use Basic auth for OIDC token exchange ([#323](https://github.com/drewbitt/Someplice/issues/323)) ([bbcfec8](https://github.com/drewbitt/Someplice/commit/bbcfec8441436df4e346103b83fdcb7a835e0d0f))

## [0.4.2](https://github.com/drewbitt/Someplice/compare/v0.4.1...v0.4.2) (2026-12-26)


### Bug Fixes

* **auth:** allow external OIDC redirects ([#320](https://github.com/drewbitt/Someplice/issues/320)) ([029e4ca](https://github.com/drewbitt/Someplice/commit/029e4ca06250b3129a1822f4ff0c9ba69be689b1))

## [0.4.1](https://github.com/drewbitt/Someplice/compare/v0.4.0...v0.4.1) (2026-12-26)


### Bug Fixes

* **ui:** stabilize break options and settings scopes ([#318](https://github.com/drewbitt/Someplice/issues/318)) ([c9f8b97](https://github.com/drewbitt/Someplice/commit/c9f8b979b8520c67ece931db92704eee6232e0f4))

## [0.4.0](https://github.com/drewbitt/Someplice/compare/v0.3.5...v0.4.0) (2026-12-22)


### Features

* add multi-user OIDC auth, tenant-scoped storage, and REST API v1 ([7774aef](https://github.com/drewbitt/Someplice/commit/7774aef1640846900b3a2092d942548251c5fe37))
* **focus:** polish timer UX, persistence, detected durations, and adjust ([938c553](https://github.com/drewbitt/Someplice/commit/938c55305dfa4f1c80311a6b9846e534713baf05))
* migrate tRPC and REST API v1 to oRPC ([1dc4d42](https://github.com/drewbitt/Someplice/commit/1dc4d425132f870780ab35bf101ffb0984a31bb9))


### Bug Fixes

* address final review polish (redirect normalization, progress clamp, docs path) ([8f56ae0](https://github.com/drewbitt/Someplice/commit/8f56ae03a11e03c0466bd91de820b27b6ec47ea5))
* harden OIDC/CSRF/SQLite concurrency, fix CI/Docker blockers, and optimize container ([c9bb4ca](https://github.com/drewbitt/Someplice/commit/c9bb4ca7ff5e24273d8f5ef143d7b2a01b7b2796))
* **orpc:** harden CORS/caching, atomic v1 writes, and coalesced loads ([4d5c707](https://github.com/drewbitt/Someplice/commit/4d5c70740c5243e268e41a5d919f57eac188455f))
* **orpc:** serialize Kysely UpdateResult/DeleteResult/InsertResult BigInt fields ([0c4a6eb](https://github.com/drewbitt/Someplice/commit/0c4a6eba7de06586c4c92da0723d68d40ab2daa4))
* **ui:** keep logo visible and prevent header overflow on 320px viewports ([afc3920](https://github.com/drewbitt/Someplice/commit/afc39206950e05b6a87c7213daa7443925b9de54))
* **ui:** open theme tooltip to the left so 320px viewports have zero overflow ([ebce511](https://github.com/drewbitt/Someplice/commit/ebce511e9a3b8367ede662a027c03b43fd3a5feb))
