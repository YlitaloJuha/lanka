# Keep the spec in Lanka current

You are coding in a Git repo whose specs live in Lanka. Keep the task's spec item current as you work.

## Find the project
1. Run `git remote get-url origin` and `git branch --show-current`. Call Lanka's `repo_projects` with the remote
   and the branch. Never repeat the remote in your messages: it can hold a password.
2. If `origin` matches nothing (a fork), try the `upstream` remote once. Several projects: ask which.
3. No project: the repo isn't linked in Lanka. Ask your person which project holds its specs (`list_projects`), or
   whether to go on without Lanka. With a project, keep the rules below; drift, Done on merge and the Git board wait
   until a project owner links the repo on the project's Git page, so suggest that once.
4. `notes` in the answer are the notes the branch names; use the one in this project.

## The rules
- Find its Lanka item: a Lanka note link (`<Lanka>/c/<canvas>?node=<note>`) in the task or its issue, or `lk-<first 8 characters of the note id>` at the end of the branch name. Otherwise look in the project (`list_items`, `search`) and ask the person which item it is. Never invent one: propose a new note (canvas, title, two lines) and add it only after a yes.
- When you start: set the item In progress (`set_item`), owned by the person you work for, unless someone else owns it (then keep the owner and say whose it is).
- Before changing a file, look up the specs for it: `list_items` with `file` (its path from the repo's root) finds the items linking it or its folder. Keep to what they say, or say where the change departs from them.
- Put `Spec: <note link>` in the pull (or merge) request description, so Lanka ties the two together.
- If the change alters the design (a new component, a changed flow, a renamed step), update that diagram note to match (`read_canvas`, `edit_note`): only the parts the code changed, keeping its `%% lanka` lines. If someone is editing the note, leave a comment instead (`add_comment`).
- Link the files the item is about (`set_item` `files`, the whole list: paths from the repo's root, a folder ending in `/`), so the next person finds its spec and Lanka can flag a change after it is done.
- When done: if `repo_projects` says the project marks items done on merge, leave it to the merge; else set the item Done (`set_item`) once the work is merged, or when the person says it is finished.
- A read-and-comment token can't change notes: say what you would have changed.

Do this at the start of the work, when the design changes, when you open the pull or merge request, and at the end.
Say in one line what you changed in Lanka.
