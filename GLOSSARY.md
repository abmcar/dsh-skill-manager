# Skill Manager

A DSH plugin that lets a user find skills on skills.sh and keep a set of them installed in the DSH skill directory.

## Language

**Skill**:
A folder with a `SKILL.md` that DSH can load into an agent.
_Avoid_: Plugin, extension

**Skill ID**:
The full identity of a skill on skills.sh, written `owner/repo/skill`.
_Avoid_: Name, slug (the skill name alone is not unique)

**Source**:
The `owner/repo` part of a Skill ID: the GitHub repository a skill was published from, as reported by skills.sh.
_Avoid_: Origin, repo

**DSH skill directory**:
The directory DSH scans for user skills (`~/.dsh/skills`), and the only place the plugin writes.
_Avoid_: Install dir, skills folder

**Managed skill**:
A skill the plugin installed and records in its manifest. Skills placed in the DSH skill directory by other means are not managed.
_Avoid_: Installed skill (ambiguous), local skill

**Manifest**:
The plugin's record of every managed skill: its Skill ID, Snapshot hash and install time.
_Avoid_: Lock file, registry

**Snapshot**:
The complete set of a skill's files as served by skills.sh at one moment.
_Avoid_: Version, release

**Snapshot hash**:
The opaque content hash skills.sh returns with a snapshot. It is the only version signal skills.sh exposes; there is no commit or version number.
_Avoid_: Version, commit, checksum

**Update available**:
A managed skill whose current Snapshot hash on skills.sh differs from the one in the manifest.

**Source gone**:
A managed skill that skills.sh no longer serves. Its local copy stays until the user uninstalls it.
_Avoid_: Deleted, broken

**Conflict**:
An install whose target folder is already taken by an unmanaged skill or by a managed skill with a different Skill ID.
_Avoid_: Duplicate (a reinstall of the same Skill ID is not a conflict)
