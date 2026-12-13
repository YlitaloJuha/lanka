// A canvas copied into a new one (Duplicate canvas): the engine does the copy; this is the title it gets.

/** "Copy of <title>", within `max` characters. */
export const copyTitle = (title: string, max = 200) => `Copy of ${title}`.slice(0, max).trim();
