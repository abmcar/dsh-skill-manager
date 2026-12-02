# Skill Manager

A DSH plugin that lets a user find skills on skills.sh and keep a set of them installed in the DSH skill directory.

## Language

**Skill**:
A folder with a `SKILL.md` that DSH can load into an agent.
_Avoid_: Plugin, extension

**Skill ID**:
The full identity of a skill on skills.sh, written `<source>/<slug>`. For GitHub-backed skills that is `owner/repo/slug`. Other Sources (such as a domain like `mintlify.com`) also appear in search.
_Avoid_: Name (the display name alone is not unique and can differ from the slug)

**Source**:
The part of a Skill ID before the slug, as reported by skills.sh: usually a GitHub `owner/repo`, sometimes a domain.
_Avoid_: Origin, repo

**Installable**:
A skill whose Source is of a kind the skills.sh download API supports. Today that means GitHub-backed Sources (`owner/repo`). Other search results are shown but cannot be installed. Whether a given Snapshot is currently served is a separate question (see Source gone).

**DSH skill directory**:
The `skills` directory under the resolved DSH home (`$DSH_HOME/skills`, default `~/.dsh/skills`) that DSH scans for user skills, and the only place the plugin writes.
_Avoid_: Install dir, skills folder

**Managed skill**:
A skill the plugin installed and records in its manifest. Skills placed in the DSH skill directory by other means are not managed.
_Avoid_: Installed skill (ambiguous), local skill

**Manifest**:
The plugin's record of every managed skill. It holds at least the Skill ID, Source, folder name, the Snapshot hash it was installed from, the Local content hash, and install and last-update times. Issue #1 owns the exact schema.
_Avoid_: Lock file, registry

**Snapshot**:
The complete set of a skill's files as served by skills.sh at one moment.
_Avoid_: Version, release

**Snapshot hash**:
The opaque content hash skills.sh returns with a snapshot. It is the only version signal skills.sh exposes; there is no commit or version number.
_Avoid_: Version, commit, checksum

**Local content hash**:
A hash of a managed skill's files as written at install or update time, used to tell whether the user has since edited them. Distinct from the Snapshot hash.
_Avoid_: Checksum

**Locally modified**:
A managed skill whose files no longer match its Local content hash.

**Update available**:
A managed skill whose current Snapshot hash on skills.sh differs from the one in the manifest.

**Source gone**:
An Installable Skill ID that skills.sh no longer serves. This can be found when installing, or later for a managed skill, whose local copy then stays until the user uninstalls it.
_Avoid_: Deleted, broken

**Conflict**:
An install whose target folder already exists and does not belong to a managed skill with the same Skill ID. That covers any unmanaged folder (whether or not DSH can load it) and a managed skill with a different Skill ID. Reserved targets (`.system`, dot-folders and the plugin's own files) are never Conflicts. They are refused outright and cannot be overwritten even with confirmation.
_Avoid_: Duplicate (a reinstall of the same Skill ID is not a conflict)
