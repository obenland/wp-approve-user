# AGENTS.md

Guidance for coding agents working in this repository. `CLAUDE.md` imports this file, so keep all shared instructions here.

## Overview

WP Approve User is a WordPress plugin that gates new user registrations behind an admin approval step. Unapproved users cannot log in (password or Application Password), and the plugin adds approve/unapprove row and bulk actions to the users list, a pending-approvals dashboard widget, rule-based auto-approval, and WP Abilities for MCP clients. The plugin is published on wordpress.org; the `trunk` branch is the release source. Pushing a tag releases the code through `.github/workflows/deploy.yml`. Merging a `Tested up to` or `.wordpress-org/` change to `trunk` publishes it to wordpress.org right away through `.github/workflows/push-asset-readme-update.yml`, unless the `Stable tag` has no release there yet. Other `README.md` changes go out with the next release.

## Commands

Use Node 26 (`.nvmrc`). `npm ci` warns that the `wp-env` patch is for an older version; that is harmless.

Three `@wordpress/env` configs exist, each with its own containers and port. All three enable `users_can_register` in an `afterStart` hook — while it is off, new users are approved right away and the plugin asks to turn registration on.

| Config | Port | Start | Used for |
| --- | --- | --- | --- |
| `.wp-env.json` | 8888 | `npm run start` | manual testing, `npm run lint:php`, Playwright single-site, `npm run screenshot` |
| `.wp-env.tests.json` | 8889 | `npm run start:tests` | PHPUnit (`npm test`, `npm run test-php-multisite`, coverage) |
| `.wp-env.multisite.json` | 8890 | `npm run start:multisite` | Playwright multisite (`npm run test:e2e:multisite`) |

If a port is taken by another project’s wp-env, override it: `WP_ENV_PORT=8899 npm run start:tests`. All three log in with `admin` / `password`.

```bash
npm ci && composer install  # wp-env, wp-scripts, Playwright; PHPUnit + WPCS into vendor/ (mounted into containers)
npm run start:tests
npm test                    # single-site PHPUnit
npm run test-php-multisite  # multisite PHPUnit (same DB, run sequentially)
npm run test-php-coverage   # needs start:tests -- --xdebug=coverage; fails below 100%
npm run get-coverage        # copy coverage.xml to the host
```

Run a single test method (wp-env drops a trailing `--`, so call PHPUnit directly):

```bash
npx wp-env run cli --config .wp-env.tests.json \
  --env-cwd=/var/www/html/wp-content/plugins/wp-approve-user \
  ./vendor/bin/phpunit -c phpunit.xml --filter test_name
```

`npm run lint` runs five linters; CI (`.github/workflows/wpcs.yml`) runs the same set, with PHPCS on the host via `composer install`.

- `lint:php` — PHPCS inside the default `cli` container, so the dev env must be running. `phpcs.xml.dist` combines WordPress and PHPCompatibilityWP for PHP 7.4 and up.
- `lint:js`, `lint:css`, `lint:md`, `lint:pkg-json` — `wp-scripts`, on the host. `lint:md` wants a heading at the top of every file, which is why `CLAUDE.md` has one.

### Playwright e2e

`tests/e2e/*.spec.js` drive `http://localhost:8888` (start `npm run start` first); `tests/e2e/multisite/` drives `http://localhost:8890`. `globalSetup` re-enables `users_can_register` via wp-cli, and specs set up and inspect the site with the helpers in `tests/e2e/utils.js`, which run WP-CLI in the container directly because every `wp-env run` asks api.wordpress.org first. Every command starts WordPress anew, so set a test up with one of them: `createUsers()` takes more PHP to run. Tests get the page of a signed-in admin as `adminPage` and that of a visitor as `page`. All tests share the admin’s session; only use the login form where the login is what gets tested. The multisite site has `SCRIPT_DEBUG` off, so its specs run the `.min` scripts. Both sites capture outgoing mail in the `wpau_captured_mail` site option instead of sending it, through the `wpau-mail-capture` mu-plugin fixture. Reports and traces land in `playwright-report/` and `test-results/`, both gitignored and distignored.

```bash
npm run test:e2e:install   # one-time chromium install
npm run test:e2e           # single-site
npm run test:e2e:js-coverage # lists code in js/ that the last test:e2e did not run
npm run test:e2e:multisite # needs npm run start:multisite
```

`js/` has no unit tests; its coverage comes from the single-site specs. CI fails when they leave any code out. A spec only counts with `test.use( { jsCoverage: true } )`, which slows down every page it opens. Nothing in the suites may depend on another server: the specs block every host but `localhost`, PHPUnit blocks outgoing requests, and `tests/fixtures/news-feed.php` stores the author’s news feed that the settings page shows.

### Visual verification for agents

**Verify UI-affecting changes in a real browser, not just by passing tests.** `scripts/screenshot.js` (`npm run screenshot`) logs in as admin and captures any wp-admin route against the running dev env. Quote the path, because zsh treats `?` as a wildcard:

```bash
npm run start
npm run screenshot -- '/wp-admin/users.php?role=wpau_pending' pending.png
npm run screenshot -- '/wp-admin/options-general.php?page=wp-approve-user' settings.png
npm run screenshot -- /wp-login.php login.png --no-login   # skip auto-login
```

Read the generated PNGs before claiming a UI change is done. For multi-step flows, write a throwaway Node script that imports `@playwright/test`'s `chromium` and follows the login pattern in `scripts/screenshot.js`; delete it when done. Long-lived coverage belongs in `tests/e2e/`.

## Architecture

### Bootstrap and closed registration

`wp-approve-user.php` is the plugin entry. It loads the whole plugin whether or not registration is open, so closing registration never switches off the login gate.

When `get_option( 'users_can_register' )` is off it also loads `noop.php`, which shows an admin notice and hooks `pre_update_option_users_can_register` to approve users without a status the moment registration gets turned on. Users created while registration is closed are approved right away.

Minimum WordPress is 6.4, minimum PHP is 7.4.

### Class layering

- `class-obenland-wp-plugins-v5.php` — vendored base class shared across the author’s plugins. Provides `hook()` (binds a method to the action/filter of the same name), textdomain handling, and settings plumbing. Treat as an external dependency; do not edit.
- `class-obenland-wp-approve-user.php` — `Obenland_Wp_Approve_User`, singleton created on `plugins_loaded` priority 0. Owns row/bulk actions, user views and `users_list_table_query_args`, the login gate (`wp_authenticate_user` for password logins, `wp_authenticate_application_password_errors` for REST/XML-RPC), registration handling, and emails. Register new hooks inside `plugins_loaded()` with `$this->hook()`.
- **Approval state changes only through** the static `mark_approved()` / `mark_unapproved()` helpers. They write the meta, destroy sessions on unapproval, and fire `wpau_approve` / `wpau_unapprove`. The approval email hangs on `wpau_approve`; the rejection email goes out when the user is deleted. Approving an approved user does nothing. Route every new approval path through them; only a user’s first status, at registration, activation or upgrade, is written directly.
- `class-wpau-dashboard-widget.php` — `WPAU_Dashboard_Widget`, the pending-approvals widget with `wp_ajax_wpau_dashboard_*` handlers; delegates to the mark helpers.
- `class-wpau-settings.php` — `WPAU_Settings`, the admin menu bubble and the Settings API page (emails, auto-approval rules) under `options-general.php?page=wp-approve-user`, or the network settings menu on multisite.
- `abilities.php` — registers `wp-approve-user/get-pending-users`, `wp-approve-user/approve` and `wp-approve-user/unapprove` via the WP Abilities API. The MCP adapter only shows abilities with the `public` meta flag (under `mcp` for adapter versions before 0.6); `show_in_rest` alone isn’t enough.

### Three-state approval model

`wp-approve-user` user meta holds one of `approved`, `unapproved`, `pending`. Missing meta means the user predates the plugin and is treated as approved; an empty value is not. Legacy boolean writes from third-party integrations are coerced to the strings by the `register_meta()` sanitize callback `sanitize_status_meta()`. Reads go the other way: the `get_user_metadata` filter `translate_status_read()` makes `get_user_meta( $id, 'wp-approve-user', true )` return `true` for `approved` and `false` for `pending` and `unapproved`. `upgrade.php` runs `wpau_upgrade_to_N()` branches on `admin_init` while the `wpau_db_version` site option is behind `$wpau_db_version` (currently 14). For schema changes, bump that variable in `wp-approve-user.php` and add a branch.

User meta owned by the plugin (all cleared by `uninstall.php`): `wp-approve-user` (status), `wp-approve-user-mail-sent`, `wp-approve-user-new-registration` (distinguishes a fresh registration from a later unapproval for the rejection email), `wp-approve-user-from-address-hint-dismissed`. IP-range rules check `REMOTE_ADDR` at registration and nothing is stored.

`count_users_by_status()` counts pending and unapproved users for the admin menu bubble, the dashboard widget, and the `views_users` links (`?role=wpau_pending`, `?role=wpau_unapproved`), only where they are shown. `users_list_table_query_args()` turns those pseudo-roles into meta lookups.

### Activation and bulk approval cron

`register_activation_hook` calls `wpau_allowlist_users()` (`cron-events.php`), which approves up to 100 users without a status per run and re-schedules `wpau_allowlist_users_cron` (+5s) until `count_users()['total_users']` is reached, to avoid timeouts on large sites. Keep the batch-and-reschedule pattern.

### Multisite

Multisite branches exist throughout: `network_admin_menu` replaces `admin_menu`, `ms_user_row_actions` mirrors `user_row_actions`, queries use `blog_id` 0 in network admin, and super admins and the site admin email user skip the approval gate. When adding admin-screen behavior, add both the single-site and the `-network` / `site-users-network` variants.

### Tests

`tests/bootstrap.php` loads `wp-approve-user.php` with `pre_option_users_can_register` forced off so `noop.php` is included too. It then unhooks `wp_approve_user_instantiate`, so no main-class hooks are registered globally: each test creates its own instance and calls `plugins_loaded()` when it needs the hooks. `WP_UnitTestCase` restores `$wp_filter` after every test, so filters added inside a test need no manual removal. Activation hooks still do not run in the harness.

PHPUnit discovers `test-*.php` anywhere under the repo; keep tests in `tests/`, one file per class or concern, named after what they cover. CI (`.github/workflows/phpunit.yml`) runs PHP 7.4 and 8.4 against latest WordPress, plus PHP 7.4/WP 6.4 and PHP 8.4/WP trunk, single-site and multisite — avoid syntax that breaks 7.4. A line no test runs fails the coverage check, `class-obenland-wp-plugins-v5.php` included.

`.github/workflows/update-tested-up-to.yml` runs PHPUnit and both Playwright suites against each new WordPress release and then raises `Tested up to` without anyone looking, so specs must neither skip nor retry.

The coding standards, PHPUnit, coverage and Playwright checks are required on `trunk`. Don’t add `paths:` or `paths-ignore:` filters under `pull_request` in their workflows: a required check that never starts never reports, and the PR can’t be merged.

Actions in `.github/workflows/` are pinned to a full commit, with the version in a comment; Dependabot updates both. A tag can be moved to other code, and some of these steps see the WordPress.org password.

## Project-specific rules

- **Three-state meta**: read the status with `Obenland_Wp_Approve_User::read_status_raw()` and compare against `'approved'` / `'unapproved'` / `'pending'`. Never compare the result of `get_user_meta()` to those strings; it returns a boolean.
- **`wpau_` prefix** for new global functions and hooks. The settings option, user meta keys and textdomain use `wp-approve-user`.
- Public actions: `wpau_approve`, `wpau_unapprove`. Public filters: `wpau_default_options`, `wpau_update_message_handler`, `wpau_message_placeholders`, `wpau_auto_approve_rules`. Document new hooks in `README.md`; don’t rename without a deprecation path.
- **No JS/CSS build step.** Each file in `js/` and `css/` has a hand-maintained `.min` sibling. Classes enqueue the `.min` variant unless `SCRIPT_DEBUG` is on, so update the minified file in the same commit as the source.
- `README.md` is the wordpress.org readme (changelog, upgrade notice, hook docs). Bump the version in the plugin header, `Stable tag`, and `package.json` together with the changelog and upgrade notice, only in the PR that prepares a release. `Tested up to` is bumped by a weekly workflow.
- `.distignore` controls what ships to wordpress.org — add new dev-only files there (`AGENTS.md`, `CLAUDE.md`, `tests/`, `scripts/` are already excluded).
