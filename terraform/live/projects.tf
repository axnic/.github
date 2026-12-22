# Projects — all managed GitHub repositories.
#
# Usage:
#   1. Instantiate the appropriate repository/* module below.
#   2. Add the module's .project_info output to local.all_projects.
#   3. Open a PR → Terraform Cloud plans.
#   4. Merge to main → Terraform Cloud applies.
#
# local.all_projects feeds the org_readme module (organization.tf) and controls
# which repos appear in the public/private profile pages.

locals {
  # Bypass actor list for axnic-bot. Empty until var.ci_github_app_id is set
  # in Terraform Cloud (see docs/CI-GitHub-App.md). When populated, it is
  # passed to every module that needs the bot so the ruleset bypass is
  # registered automatically.
  #
  # When adding a new repo that needs the bot:
  #   1. Pass ruleset_bypass_actors = local.ci_bypass_actors to its module.
  #   2. Add its project_info.name to ci_bot_repos in ci_app.tf.
  ci_bypass_actors = var.ci_github_app_id != "" ? [{
    actor_id    = tonumber(var.ci_github_app_id)
    actor_type  = "Integration"
    bypass_mode = "always"
  }] : []

  all_projects = [
    module.pi_extension_settings.project_info,
    module.pi_aks_user_question.project_info,
    # go / pulumi repos set their own `type`; only pi_extension is rendered by
    # the profile templates. base-module repos have no `type`, so tag them "other".
    module.rtunk.project_info,
    merge(module.la_boiste.project_info, { type = "other" }),
    module.pulumi_garage.project_info,
    module.pulumi_pocket_id.project_info,
    merge(module.medieval_claude.project_info, { type = "other" }),
    merge(module.argocd_extension_application_map.project_info, { type = "other" }),
    merge(module.gitsym.project_info, { type = "other" }),
    merge(module.n8n_nodes_paperless_ngx.project_info, { type = "n8n_extension" }),
  ]
}

# ---------------------------------------------------------------------------
# rtunk — One command for linters, formatters and security scanners, adopted via imports.tf.
# ---------------------------------------------------------------------------
module "rtunk" {
  source    = "../modules/repository/go"
  providers = { github = github, toml = toml }

  name        = "rtunk"
  description = "One command for your linters, formatters and security scanners. Open source, 100% local."
  features    = ["issues", "wiki", "projects"]
  # Module path in go.mod.
  go_modules = ["github.com/axnic/rtunk"]

  ci_workflow = "merge_group,pull_request,push.qa.yaml"

  # Central CI callers. The commit format is the default (gitsym: symbol types, `=` = refactor/CI),
  # so its commitlint passes on the direct push to main.
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core", "go", "security", "release:go", "wiki", "oss"]
  # 1 USD/month: decided by the owner
  pr_agent = { monthly_budget_usd = 1 }
}

# ---------------------------------------------------------------------------
# la-boiste — Code agents in a sealed container, reached over SSH, adopted via imports.tf.
# ---------------------------------------------------------------------------
module "la_boiste" {
  source    = "../modules/repository/go"
  providers = { github = github, toml = toml }

  name        = "la-boiste"
  description = "Code agents in a sealed container, reached over SSH. Local and free."
  features    = ["issues"]

  ci_workflow = "merge_group,pull_request,push.qa.yaml"

  # Central CI callers. No release group: the release workflow is written by hand in the repository
  # (goreleaser with the zig compiler of the darwin/arm64 build).
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core", "go", "security", "oss"]
  # main is not protected for now: the owner pushes directly to it.
  ruleset_enforcement = "disabled"
  # CodeQL does not analyze the experimentations: they are not shipped.
  workflow_params = {
    scan_paths_ignore = ["docs/experimentations"]
  }
  # TODO(owner): set pr_agent.monthly_budget_usd (never set a budget by default)
}

# ---------------------------------------------------------------------------
# pulumi-garage — Pulumi provider for Garage (S3 object store), adopted via imports.tf.
# ---------------------------------------------------------------------------
module "pulumi_garage" {
  source    = "../modules/repository/pulumi"
  providers = { github = github, toml = toml }

  name         = "pulumi-garage"
  description  = "Pulumi provider for Garage (S3 object store)"
  extra_topics = ["go", "pulumi-provider", "garage"]
  features     = ["issues", "discussions"]

  # Conventional Commits, as before the commit format became a setting (default: gitsym).
  commit_format = "cc"

  ci_workflow    = "merge_group,pull_request,push.qa.yaml"
  npm_packages   = ["@axnic/pulumi-garage"]
  pypi_packages  = ["pulumi-garage"]
  nuget_packages = ["Axnic.Pulumi.Garage"]

  # Central CI callers: pulumi defaults + oss + e2e. The per-version E2E callers
  # are managed by e2e.sync (CI app secrets: ci_app.tf), not by Terraform.
  # `issues` is opt-in (the former stale job only ran in dry-run mode).
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core", "go", "security", "pulumi", "release:pulumi", "oss", "e2e"]
  # 1 USD/month: decided by the owner
  pr_agent = { monthly_budget_usd = 1 }
}

# ---------------------------------------------------------------------------
# pulumi-pocket-id — Pulumi provider for Pocket ID, adopted via imports.tf.
# ---------------------------------------------------------------------------
module "pulumi_pocket_id" {
  source    = "../modules/repository/pulumi"
  providers = { github = github, toml = toml }

  name         = "pulumi-pocket-id"
  description  = "Pulumi provider for Pocket ID"
  extra_topics = ["go", "pulumi-provider", "pocket-id"]
  features     = ["issues", "discussions"]

  # Conventional Commits, as before the commit format became a setting (default: gitsym).
  commit_format = "cc"

  ci_workflow    = "merge_group,pull_request,push.qa.yaml"
  npm_packages   = ["@axnic/pulumi-pocket-id"]
  pypi_packages  = ["pulumi-pocket-id"]
  nuget_packages = ["Axnic.Pulumi.PocketId"]

  # Central CI callers: same groups as pulumi-garage. The per-version E2E callers
  # are managed by e2e.sync (CI app secrets: ci_app.tf), not by Terraform.
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core", "go", "security", "pulumi", "release:pulumi", "oss", "e2e"]
  # 1 USD/month, same as pulumi-garage: TODO(owner) confirm
  pr_agent = { monthly_budget_usd = 1 }
}

# ---------------------------------------------------------------------------
# medieval-claude — Claude Code enchantments (JavaScript), adopted via imports.tf.
# ---------------------------------------------------------------------------
module "medieval_claude" {
  source    = "../modules/repository/base"
  providers = { github = github, toml = toml }

  name        = "medieval-claude"
  description = "Des enchantements pour Claude Code : la forme change, le fond jamais."
  features    = ["issues", "wiki", "projects"]

  # Conventional Commits, as before the commit format became a setting (default: gitsym).
  commit_format = "cc"

  # Central CI callers: core only.
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core"]
  # No Go here (core.scan analyzes Go by default and CodeQL fails without Go code): the plugins'
  # hooks are JavaScript.
  workflow_params = {
    scan_languages = ["javascript-typescript"]
  }
  # 1 USD/month: decided by the owner
  pr_agent = { monthly_budget_usd = 1 }
}

# ---------------------------------------------------------------------------
# argocd-extension-application-map — Argo CD UI extension (TypeScript), adopted via imports.tf.
# ---------------------------------------------------------------------------
module "argocd_extension_application_map" {
  source    = "../modules/repository/base"
  providers = { github = github, toml = toml }

  name        = "argocd-extension-application-map"
  description = "See how your Argo CD applications depend on each other: an interactive map, right in the UI."
  features    = ["issues"]

  # Gitmoji (`:code: (scope): Subject`), enforced by the repository's commitlint.
  commit_format = "gitmoji"

  # Central CI callers, while the repository migrates off its own workflows.
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core", "security", "oss", "release:npm", "release:argocd-extension"]
  # No Go here (core.scan analyzes Go by default and CodeQL fails without Go code).
  workflow_params = {
    scan_languages = ["javascript-typescript"]
    # Bundle produced by `mise run ci:build`, attached to the release.
    extension_archive = "dist/extension-application-map.tar"
  }
  # 1 USD/month: decided by the owner
  pr_agent = { monthly_budget_usd = 1 }

  # Bot secrets: see ci_app.tf.
  ruleset_bypass_actors = local.ci_bypass_actors
}

# ---------------------------------------------------------------------------
# gitsym — Git convention built on Conventional Commits and gitmoji (Node.js), created by Terraform.
# ---------------------------------------------------------------------------
module "gitsym" {
  source    = "../modules/repository/base"
  providers = { github = github, toml = toml }

  name        = "gitsym"
  description = "Conventional Commits meets gitmoji: a git convention that reads at a glance, with its commitlint config."
  features    = ["issues"]

  # Central CI callers: core, security and the npm release of packages/commitlint. The repository's
  # mise tasks (ci:commitlint, security:audit, ci, ci:build) satisfy the plan-time guard.
  # Static repository: no PR-Agent.
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core", "security", "release:npm"]
  # No Go here (core.scan analyzes Go by default and CodeQL fails without Go code).
  workflow_params = {
    scan_languages = ["javascript-typescript"]
    # The npm package lives in a sub-directory.
    npm_dir = "packages/commitlint"
    # The release commits the version to package.json; `release` is not one of the scopes of the repository.
    npm_commit_message = "=[commitlint]: Bump the package version to %s"
  }

  # Organisation admins may push straight to main (static repository, single maintainer), and
  # axnic-bot commits the released version (release:npm); the ruleset still applies to everyone else.
  ruleset_bypass_actors = concat([{
    actor_id    = 1 # OrganizationAdmin
    actor_type  = "OrganizationAdmin"
    bypass_mode = "always"
  }], local.ci_bypass_actors)
}

# ---------------------------------------------------------------------------
# n8n-nodes-paperless-ngx — n8n community node for Paperless-ngx (TypeScript), adopted via imports.tf.
# ---------------------------------------------------------------------------
# The repository was named n8n-nodes-paperless before.
moved {
  from = module.n8n_nodes_paperless
  to   = module.n8n_nodes_paperless_ngx
}

module "n8n_nodes_paperless_ngx" {
  source    = "../modules/repository/base"
  providers = { github = github, toml = toml }

  name        = "n8n-nodes-paperless-ngx"
  description = "n8n community node to manage your documents with Paperless-ngx."
  features    = ["issues"]

  # Commit format: gitsym (the default), enforced by the repository's commitlint.

  # Central CI callers: core (eslint through ci:lint, rtunk, commitlint, CodeQL), security, e2e
  # (the node against Paperless-ngx 2.20 to 3.3: the callers per version are managed by e2e.sync)
  # and the npm release (`mise run ci` + `ci:build`, then a staged `npm stage publish`).
  # TODO(owner): set required_status_checks after the first PR run (see AGENTS.md).
  terraform_app_id = var.github_app_id
  workflow_groups  = ["core", "security", "e2e", "release:npm"]
  # No Go here (core.scan analyzes Go by default and CodeQL fails without Go code).
  workflow_params = {
    scan_languages = ["javascript-typescript"]
    # The release commits the version to package.json; `release` is not one of the scopes of the repository.
    npm_commit_message = "=[repo]: Bump the package version to %s"
  }
  # 1 USD/month: TODO(owner) confirm
  pr_agent = { monthly_budget_usd = 1 }

  # axnic-bot commits the released version (release:npm); secrets: see ci_app.tf.
  ruleset_bypass_actors = local.ci_bypass_actors
}
