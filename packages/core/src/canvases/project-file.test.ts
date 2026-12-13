import { describe, expect, it } from 'vitest';
import { PROJECT_FILE, encodeProjectFile, projectFolderName } from './project-file.ts';

describe('project.json', () => {
  it('is named project.json', () => {
    expect(PROJECT_FILE).toBe('project.json');
  });

  it('writes canonical JSON: sorted keys, two spaces, a newline', () => {
    const text = encodeProjectFile({ name: 'Design', id: 'p-1', host: { projectId: 'h', url: 'https://x.test' } });
    expect(text).toBe('{\n  "host": {\n    "projectId": "h",\n    "url": "https://x.test"\n  },\n  "id": "p-1",\n  "name": "Design"\n}\n');
  });

  it('names a project folder after the project, never like a canvas folder part', () => {
    expect(projectFolderName('Design / UX')).toBe('Design - UX');
    expect(projectFolderName('')).toBe('Project');
    expect(projectFolderName('files')).toBe('files project');
    expect(projectFolderName('Text')).toBe('Text project');
    expect(projectFolderName('con')).toBe('con-');
  });
});
