// Canvas templates: the built-in ones (framed sections, laid out by `layoutSections`) and the small preview New canvas
// shows for every template, built-in or a team's. Team templates are canvases marked on the server (templates.ts).

import { GROUP_PADDING, estimateNoteHeight } from './canvas.ts';
import { FILE_NODE, TEXT_NODE, type BlockManifest, type GroupManifest } from './format.ts';
import { layoutSections, type SectionCanvas } from './sections.ts';
import type { TemplatePreview } from '../api.ts';

export interface CanvasTemplate {
  id: string;
  title: string;
  description: string;
  /** The sections for a canvas called `name`; `today` is `YYYY-MM-DD`. */
  sections(name: string, today: string): SectionCanvas;
}

const fence = '```';
const lines = (...l: string[]) => l.join('\n');
/** `YYYY-MM-DD` plus `n` days. */
const daysAfter = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// Each template is a worked example from one fictional team, Kestrel Works (solar weather stations and their phone app):
// filled in so a person sees how a good one reads, then overwrites it.

const featureSpec = (name: string): SectionCanvas => {
  return {
    title: name,
    rows: [
      [
        {
          title: 'Why',
          accent: '3b82f6',
          columns: [
            [
              {
                w: 420,
                title: name,
                body: lines(
                  `# ${name}`,
                  'Example: frost alerts. The app warns a grower on their phone when their station expects frost tonight, early enough to cover the crop.',
                  '',
                  '| | |',
                  '|---|---|',
                  '| Status | Draft |',
                  '| Decide by | Friday |',
                  '| Next | Open questions · Plan |',
                ),
              },
            ],
            [
              {
                w: 340,
                title: 'Problem',
                body: lines(
                  'Growers check the app at breakfast, after the frost has already hit. "I only learn about it when the leaves are black."',
                  '',
                  '- Who has it: the 1,200 growers with a station, every spring and autumn',
                  '- What it costs them: a night of frost can take a whole seedling bed',
                  '- How they get by: a paper thermometer and a phone alarm at 3 am',
                ),
              },
              {
                w: 340,
                title: 'Goals and non-goals',
                body: lines(
                  '**Goals**',
                  "- An alert 3 hours before the forecast low drops under the grower's threshold",
                  '- One tap to snooze until tomorrow',
                  '',
                  '**Not this time**',
                  '- Wind, rain or heat alerts',
                  '- Text messages: push only',
                ),
              },
            ],
          ],
        },
        {
          title: 'Design',
          accent: '8b5cf6',
          columns: [
            [
              {
                w: 560,
                title: 'Flow',
                body: lines(
                  `${fence}mermaid`,
                  'flowchart LR',
                  '  Station@{ icon: "mdi:thermometer", form: "circle", label: "Station" } --> Gateway[Gateway]',
                  '  Gateway --> Forecast[Forecast check]',
                  '  Forecast --> Push[Push alert]',
                  "  Push --> Grower[Grower's phone]",
                  '  %% lanka Forecast: planned',
                  '  %% lanka Push: planned, blocked by #Forecast',
                  '  %% lanka Grower: not-planned',
                  fence,
                  '',
                  'When the forecast drops below the grower’s threshold, send one alert three hours before the low. Skip stations that are offline.',
                ),
              },
              {
                w: 560,
                title: 'Interface',
                body: lines(
                  'What the app and the forecast service agree on, before the build.',
                  '',
                  '- `getFrostRisk(stationId)` returns the forecast low and the hour it falls under 0 °C, or "no data"',
                  '- `setThreshold(stationId, celsius)` returns the saved threshold (default 1 °C)',
                  '- A push carries the station name, the forecast low and a snooze link',
                ),
              },
            ],
          ],
        },
      ],
      [
        {
          title: 'Done when',
          accent: '22c55e',
          columns: [
            [
              {
                w: 420,
                title: 'Acceptance',
                track: { state: 'planned' },
                body: lines(
                  '- [ ] A station forecast to hit -1 °C sends one alert, 3 hours ahead (give or take 15 minutes)',
                  '- [ ] Snoozing silences it until noon the next day',
                  '- [ ] A station offline for 6 hours sends none and shows "no data"',
                  '- [ ] 10,000 stations are checked within 5 minutes',
                ),
              },
            ],
            [
              {
                w: 340,
                title: 'Open questions',
                body: lines(
                  '- [ ] Do we alert at the forecast low, or at the hour it crosses the threshold?',
                  '- [ ] Does a grower with five stations get five alerts or one?',
                  '',
                  'Comment on a note (the speech bubble in its header) to discuss one; type @ to ask someone.',
                ),
              },
            ],
          ],
        },
        {
          title: 'Plan',
          accent: 'f59e0b',
          columns: [
            [
              { w: 260, title: 'Build it', track: { state: 'planned' }, body: 'Forecast check, alert rules and the push. Link the pull request here: Lanka shows its state and CI.' },
            ],
            [
              { w: 260, title: 'Test and release', track: { state: 'planned' }, body: "Replay last April's frost nights through it; then switch it on for 50 growers." },
            ],
          ],
        },
      ],
    ],
  };
};

const designDoc = (name: string): SectionCanvas => ({
  title: name,
  rows: [
    [
      {
        title: 'Summary',
        accent: '3b82f6',
        columns: [
          [
            {
              w: 420,
              title: name,
              body: lines(
                `# ${name}`,
                'Example: a queue in front of reading ingest. Stations send a reading every minute and the ingest API writes each one straight to the database, so a slow write drops readings. A queue between them turns a bad minute into a short delay.',
                '',
                '| | |',
                '|---|---|',
                '| Status | Draft |',
                '| Reviewers | Platform and firmware leads |',
                '| Review by | End of next week |',
              ),
            },
          ],
          [
            {
              title: 'Context',
              body: lines(
                'The ingest API takes about 20 readings a second and writes each before it answers. When the database is slow, the station times out after 10 s and discards the reading. Last month we lost 4% of readings in one night.',
                '',
                '- Constraints: stations retry once, then drop; firmware cannot change before 2.4',
                '- Assumptions: growth to 10,000 stations (170 readings a second) within a year',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Proposal',
        accent: '8b5cf6',
        columns: [
          [
            {
              w: 560,
              title: 'Design',
              body: lines(
                `${fence}mermaid`,
                'flowchart LR',
                '  Station[Station] --> Ingest[Ingest API]',
                '  Ingest --> Queue[[Reading queue]]',
                '  Queue --> Worker[Writer]',
                '  Worker --> Store[(Readings database)]',
                fence,
                '',
                'The API checks the reading and answers in under 50 ms; the writer batches 500 readings per write. Click a shape or an arrow to change it.',
              ),
            },
          ],
          [
            {
              title: 'Details',
              body: lines(
                '- **Data:** readings stay in the queue up to 24 hours; the database keeps them for 2 years',
                '- **Interfaces:** the API answers 202 instead of 201; stations ignore the difference',
                '- **Failure:** if the writer is down, the queue grows and an alert fires at 10 minutes of lag',
                '- **Security and privacy:** station ids only, no names or locations in the queue',
                '- **Cost:** about 40 euros a month for a managed queue',
              ),
            },
          ],
        ],
      },
      {
        title: 'Alternatives',
        accent: '64748b',
        columns: [
          [
            {
              w: 420,
              title: 'Alternatives considered',
              body: lines(
                '| Option | Good | Bad |',
                '|---|---|---|',
                '| Do nothing | No work | Another night like last month |',
                '| Faster database | One fewer part | Pays for the peak all day; still drops at the limit |',
                '| Stations buffer longer | No server cost | Needs firmware 2.4; a station that dies loses its buffer |',
                '',
                'The queue wins: it fixes the cause and needs no firmware change.',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Rollout',
        accent: 'f59e0b',
        columns: [
          [
            {
              w: 420,
              title: 'Risks',
              body: lines(
                '| Risk | Likely | Mitigation |',
                '|---|---|---|',
                '| Readings arrive out of order | Medium | The writer sorts by station time, not arrival |',
                '| Queue fills during a long outage | Low | Alert at 10 minutes of lag; 24 hours leaves room |',
                '| Duplicates after a retry | Medium | The database ignores a repeated station and minute |',
              ),
            },
          ],
          [
            {
              title: 'Rollout plan',
              body: lines(
                '1. Shadow mode: the queue runs beside the old path for a week, and we compare counts',
                '2. Ten percent of stations',
                '3. All stations; remove the old path after two quiet weeks',
                '',
                '**Backing out:** one flag sends the API back to writing directly.',
              ),
            },
          ],
        ],
      },
      {
        title: 'Review',
        accent: 'ec4899',
        columns: [
          [
            {
              title: 'Open questions',
              body: lines(
                '- [ ] Managed queue, or the one we already run for notifications?',
                '- [ ] Is 24 hours of retention enough for a long weekend outage?',
                '',
                'Reviewers: comment on the words you mean (select them, then Comment).',
              ),
            },
            { title: 'Decision', track: { state: 'planned' }, body: 'Not decided yet. When it is, write: approved, changed or dropped, and by whom. Set this note Done.' },
          ],
        ],
      },
    ],
  ],
});

const decisionRecord = (name: string): SectionCanvas => ({
  title: name,
  rows: [
    [
      {
        title: 'Context',
        accent: '3b82f6',
        columns: [
          [
            {
              w: 420,
              title: name,
              body: lines(
                `# ${name}`,
                'Example: which database should the station sync service use for readings and station settings?',
                '',
                '| | |',
                '|---|---|',
                '| Status | Proposed |',
                '| Decide by | Friday |',
                '| Deciders | Platform lead, firmware lead |',
              ),
            },
          ],
          [
            {
              title: 'Forces',
              body: lines(
                'Today the service keeps one JSON file per station on disk. It works at 300 stations and will not at 10,000.',
                '',
                '- Must: survive a server restart without losing readings; answer "last 24 hours of one station" in under 200 ms',
                '- Should: run on what the two-person platform team already knows',
                '- Nice to have: cheap to keep two years of readings',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Options',
        accent: '8b5cf6',
        columns: [
          [
            {
              title: 'PostgreSQL with a time extension',
              track: { state: 'planned' },
              body: lines(
                'One Postgres, readings in a table partitioned by month.',
                '',
                '**Good:** the team knows it; one system for readings and settings; plain SQL for reports',
                '',
                '**Bad:** we run backups and upgrades ourselves; the table needs care past a billion rows',
              ),
            },
          ],
          [
            {
              title: 'A managed time-series database',
              track: { state: 'not-planned' },
              body: lines(
                'A hosted store built for readings.',
                '',
                '**Good:** fast ranges, automatic downsampling, no servers to run',
                '',
                '**Bad:** nobody here knows its query language; settings still need a second database; about 400 euros a month',
              ),
            },
          ],
          [
            {
              title: 'Do nothing',
              track: { state: 'not-planned' },
              body: lines(
                'Keep a JSON file per station.',
                '',
                '**Good:** no migration, no cost',
                '',
                '**Bad:** a restart reads every file (6 minutes at 1,000 stations); two writers can corrupt one file',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Outcome',
        accent: '22c55e',
        columns: [
          [
            {
              w: 420,
              title: 'Decision',
              body: lines(
                'Each option is a proposal: vote with 👍 in its header.',
                '',
                'We chose **PostgreSQL** because it meets both musts and the team can run it from day one. Votes: 4 for Postgres, 1 for the managed database, none for doing nothing.',
                '',
                'Then set the chosen option Planned and this record Accepted.',
              ),
            },
          ],
          [
            {
              title: 'Consequences',
              body: lines(
                '- Easier: one database to learn, back up and query',
                '- Harder: we own upgrades and backups; plan a nightly restore test',
                '- Follow-ups: move the JSON files over; revisit if readings pass a billion rows',
              ),
            },
          ],
        ],
      },
    ],
  ],
});

const releasePlan = (name: string, today: string): SectionCanvas => ({
  title: name,
  rows: [
    [
      {
        title: 'Release',
        accent: '3b82f6',
        columns: [
          [
            {
              w: 420,
              title: name,
              body: lines(
                `# ${name}`,
                'Example: station firmware 2.4. Every station keeps readings through a longer outage, and can still roll back if an update fails on a mountainside.',
                '',
                '| | |',
                '|---|---|',
                '| Release day | In three weeks, a Tuesday |',
                '| Release lead | Firmware lead |',
              ),
            },
          ],
          [
            {
              title: 'Scope',
              body: lines(
                '**In**',
                '- Store 72 hours of readings when offline (was 6)',
                '- Safer update: the old version stays until the new one has reported in',
                '',
                '**Out**',
                '- The new battery gauge (2.5)',
                '- Anything that changes the radio',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Dates',
        accent: '8b5cf6',
        columns: [
          [
            { title: 'Scope frozen', track: { state: 'planned', due: today }, body: 'Nothing new goes in after this. A late request waits for 2.5.' },
            { title: 'Build', track: { state: 'planned', start: today, due: daysAfter(today, 13) }, body: 'Firmware built and flashed on the 12 bench stations.' },
          ],
          [
            {
              title: 'Test and fix',
              track: { state: 'planned', start: daysAfter(today, 14), due: daysAfter(today, 20) },
              body: 'A week on the roof test rig, with a power cut and an interrupted update. Done when none of the 12 loses a reading.',
            },
            { title: 'Release', track: { state: 'planned', due: daysAfter(today, 21) }, body: 'Change the dates in the state menu (select a note, press S). The Overview page draws them on a timeline.' },
          ],
        ],
      },
    ],
    [
      {
        title: 'Work',
        accent: 'f59e0b',
        columns: [
          [
            { title: 'Write the release notes', track: { state: 'planned' }, body: 'What changed for growers: "Your station now keeps three days of readings if the signal drops."' },
            { title: 'Update the field manual', track: { state: 'planned' }, body: "The installers' pages on offline behaviour and the update light." },
            { title: 'Tell support and sales', track: { state: 'planned' }, body: 'A 10-line brief; the Tasks board shows this work by state.' },
          ],
        ],
      },
      {
        title: 'Release day',
        accent: '22c55e',
        columns: [
          [
            {
              title: 'Checklist',
              body: lines(
                '- [ ] Signing key and the 2.3 image stored for rollback',
                '- [ ] Update tried on a bench station, with the power pulled halfway',
                '- [ ] Release notes and manual out',
                '- [ ] First 100 stations updated; watch check-ins for an hour',
              ),
            },
            {
              title: 'Rollback',
              body: lines('If more than 2% of updated stations miss a check-in for an hour, the release lead stops the rollout.', '', '1. Pause the update server', '2. Tell updated stations to boot the 2.3 image they still hold'),
            },
          ],
        ],
      },
    ],
  ],
});

const incidentReview = (name: string): SectionCanvas => ({
  title: name,
  rows: [
    [
      {
        title: 'Summary',
        accent: 'ef4444',
        columns: [
          [
            {
              w: 420,
              title: name,
              body: lines(
                `# ${name}`,
                'Example: a hardware fault. Batch 7 stations let water into the enclosure after the first hard frost, and 31 stopped reporting. Blameless: about the process, not the people.',
                '',
                '| | |',
                '|---|---|',
                '| Severity | 2: customers lost data, no one hurt |',
                '| Started | Day 0, 06:40 |',
                '| Resolved | Day 6, 16:00 |',
                '| Impact | 31 of 220 batch 7 stations; 5 growers without readings for up to 6 days |',
              ),
            },
          ],
        ],
      },
      {
        title: 'Timeline',
        accent: '8b5cf6',
        columns: [
          [
            {
              w: 520,
              title: 'What happened',
              body: lines(
                '| When (UTC) | What happened |',
                '|---|---|',
                '| Day 0, 06:40 | Detected: 12 stations in one region stop reporting overnight |',
                '| Day 1, 11:00 | Cause suspected: a returned unit has water on the circuit board |',
                '| Day 2, 15:30 | Contained: batch 7 shipments stopped; growers told |',
                '| Day 6, 16:00 | Resolved: all affected stations swapped for ones with a new gasket |',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Causes',
        accent: 'f59e0b',
        columns: [
          [
            {
              title: 'Root cause',
              body: lines(
                '1. Why did stations fail? Water reached the board.',
                '2. Why? The gasket shrank at -5 °C and left a gap.',
                '3. Why? Batch 7 used a new rubber that was tested at 20 °C only.',
                '4. Why? The supplier change was approved without a cold test.',
              ),
            },
          ],
          [
            {
              title: 'What went well',
              body: lines('- Support spotted the pattern on day 0, from the map of silent stations', '- Growers got a swap within 3 days'),
            },
            {
              title: 'What went badly',
              body: lines('- Nobody owned the supplier change, so no one asked for a cold test', '- It took a day to learn which batch each station came from'),
            },
          ],
        ],
      },
      {
        title: 'Actions',
        accent: '22c55e',
        columns: [
          [
            {
              title: 'Cold-test every material change',
              track: { state: 'planned' },
              body: '24 hours at -20 °C, then a water spray. Select a note and press S to give it an owner and a due date.',
            },
            { title: 'Alert on a silent cluster', track: { state: 'planned' }, body: 'Page the person on call when 5 stations in one region go quiet within an hour.' },
            { title: 'Record the batch on every station', track: { state: 'planned' }, body: 'Show it in the admin page, so a recall takes minutes and not a day.' },
          ],
        ],
      },
    ],
  ],
});

const engineeringReview = (name: string): SectionCanvas => ({
  title: name,
  rows: [
    [
      {
        title: 'Design brief',
        accent: '3b82f6',
        columns: [[{
          title: name,
          w: 570,
          body: lines(
            `# ${name}`,
            'The new weather station board needs to fit the existing enclosure. Keep the lid, mounting posts and cable entry unchanged.',
            '',
            '**Review decision**  Can we build the first five units with this board revision?',
          ),
        }]],
      },
      {
        title: 'Verification',
        accent: '22c55e',
        columns: [
          [{
            title: 'Board fit',
            w: 235,
            track: { state: 'planned' },
            body: lines('## Requirements', '- [ ] All four holes align with the posts.', '- [ ] The lid closes without touching the board.'),
          }],
          [{
            title: 'Cable access',
            w: 235,
            track: { state: 'planned' },
            body: lines('## Acceptance criteria', '- [ ] The plug seats fully.', '- [ ] The cable clears the lid seal.'),
          }],
        ],
      },
    ],
    [
      {
        title: 'Design dependencies',
        accent: '8b5cf6',
        columns: [[{
          title: 'Mechanical and electrical interfaces',
          w: 570,
          body: lines(
            `${fence}mermaid`,
            'flowchart LR',
            '  Case[Enclosure dimensions] --> Board[PCB layout] --> Fit[Fit check]',
            '  %% lanka Case: planned',
            '  %% lanka Board: planned, blocked by #Case',
            '  %% lanka Fit: planned, blocked by #Board',
            fence,
            '',
            'Confirm the mounting pattern before releasing the board drawing.',
          ),
        }]],
      },
      {
        title: 'Review record',
        accent: 'f59e0b',
        columns: [[{
          title: 'Prototype inspection',
          w: 510,
          body: lines('## Evidence', 'Link the marked-up drawing, fit photos and inspection report here. Record the enclosure and PCB revisions with each result.',
            '', '## Decision', 'Pending inspection. Record who reviewed the assembly and which changes still need a follow-up.'),
        }]],
      },
    ],
  ],
});

/** Also used by the example library. A real, editable exercise, never assigned to the person trying it. */
export const welcomeCanvas = (name: string): SectionCanvas => ({
  title: name,
  rows: [[
    {
      title: 'City bike share',
      accent: '20B486',
      columns: [[
        { title: name, w: 280, body: lines(`# ${name}`, 'Launch 100 e-bikes at 10 stops. Click a note to edit it.') },
        { title: 'Riverside pilot', w: 280, body: lines('![cover: An orange city bike on the riverside path](/riverfront.svg)', '', '**Dock lights** · Click a swatch to copy its hex code.', '', '- Ready #20B486', '- In use #4388ED', '- Check #F2AE42', '- Offline #E76953', '', 'Try **Show image inline** in the note tools, then **Use image as cover**.') },
      ]],
    },
    {
      title: 'Plan the ride',
      accent: '4388ED',
      columns: [[
        { title: 'From pick-up to drop-off', w: 360, body: lines(
          fence + 'mermaid',
          'flowchart LR',
          '  Find@{ icon: "mdi:map-marker-outline", form: "rounded", label: "Find a bike" }',
          '  Unlock@{ icon: "mdi:lock-open-outline", form: "rounded", label: "Unlock" }',
          '  Ride@{ icon: "mdi:bicycle-electric", form: "rounded", label: "Ride" }',
          '  Dock@{ icon: "mdi:lock-check-outline", form: "rounded", label: "Dock bike" }',
          '  End@{ icon: "mdi:receipt-outline", form: "rounded", label: "End trip" }',
          '  Find --> Unlock --> Ride',
          '  Ride --> Dock -->|locked| End',
          '  %% lanka End: planned',
          fence, '',
          'Stop billing when the dock locks, even offline. Click **End trip** to see the task.',
        ) },
        { title: 'First 10 stations', w: 360, body: lines('| Area | Stops | Bikes |', '| --- | --- | --- |', '| Rail station | 3 | 36 |', '| University | 4 | 40 |', '| Riverfront | 3 | 24 |') },
      ]],
    },
    {
      title: 'Test the docks',
      accent: 'F2AE42',
      columns: [[
        { title: 'Pilot rides', w: 280, body: lines('Tick a box to see progress.', '', '- [x] Fit the docking rail', '- [x] Test the lock sensor', '- [ ] Check the green light', '- [ ] Check the meter stops', '- [ ] Verify the fare', '- [ ] Try an offline return') },
        { title: 'Ask the Assistant', w: 280, body: lines('Set up **Connect AI**, then ask **Assistant**.', '', '> How do riders know the trip is over if their phone is offline? Add a test to the checklist.', '', 'Select **Review** to check the edit before applying it.') },
      ]],
    },
  ]],
});

/** The built-in templates, in the order New canvas offers them. */
export const CANVAS_TEMPLATES: readonly CanvasTemplate[] = [
  { id: 'feature-spec', title: 'Feature spec', description: 'The problem, a tracked flow, its interface, acceptance checks and the plan.', sections: featureSpec },
  { id: 'design-doc', title: 'Design doc', description: 'Context, proposal, alternatives and rollout, for review before the build (an RFC).', sections: designDoc },
  { id: 'engineering-review', title: 'Engineering review', description: 'Mechanical and electrical dependencies, acceptance checks and an inspection record.', sections: engineeringReview },
  { id: 'decision-record', title: 'Decision record', description: 'One decision: its forces, the options as proposals to vote on, and the outcome.', sections: decisionRecord },
  { id: 'release-plan', title: 'Release plan', description: 'Dated milestones, the work as tracked notes, and the release-day checklist.', sections: releasePlan },
  { id: 'incident-review', title: 'Incident review', description: 'A blameless look back: what happened when, why, and tracked actions.', sections: incidentReview },
  { id: 'welcome', title: 'Welcome to Lanka', description: 'Plan a city bike share pilot. Explore the ride diagram, try the checklist and review an Assistant edit.', sections: welcomeCanvas },
];

/** A built-in template's notes, frames and bodies (by note id) for a canvas called `name`. */
export function templateContent(t: CanvasTemplate, name: string, now = new Date()): { blocks: BlockManifest[]; groups: GroupManifest[]; bodies: Record<string, string> } {
  return layoutSections(t.sections(name, now.toISOString().slice(0, 10)), now.toISOString());
}

const PREVIEW_NOTES = 120;

/** Where notes and frames sit, for the small picture New canvas draws; `heights` holds measured note heights by id. */
export function templatePreview(content: { blocks: BlockManifest[]; groups: GroupManifest[]; bodies: Record<string, string> }, heights?: Map<string, number>): TemplatePreview {
  const notes = [...content.blocks].sort((a, b) => a.z - b.z).slice(0, PREVIEW_NOTES).map((b) => {
    const w = Number(b.w) || 280;
    const body = content.bodies[b.id] ?? '';
    const ratio = Number((b.file as { thumbnailAspectRatio?: number } | undefined)?.thumbnailAspectRatio) || 1.6;
    const h = heights?.get(b.id) ?? (b.type === TEXT_NODE ? estimateNoteHeight(body, w) : b.type === FILE_NODE ? Math.round(w / ratio) + 50 : Number(b.h) || 200);
    const kind = b.type !== TEXT_NODE ? 'file' : /^[ \t]*(```|~~~)[ \t]*(mermaid)[ \t]*\r?$/m.test(body) ? 'diagram' : 'note';
    return { id: b.id, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(w), h: Math.round(h), kind: kind as TemplatePreview['notes'][number]['kind'], ...(b.state ? { tracked: true as const } : {}) };
  });
  const byId = new Map(notes.map((n) => [n.id, n]));
  const frames = content.groups.flatMap((g) => {
    const members = g.memberIDs.flatMap((m) => byId.get(m) ?? []);
    if (!members.length) return [];
    const p = GROUP_PADDING;
    const x = Math.min(...members.map((m) => m.x)) - p;
    const y = Math.min(...members.map((m) => m.y)) - p;
    return [{ x, y, w: Math.max(...members.map((m) => m.x + m.w)) + p - x, h: Math.max(...members.map((m) => m.y + m.h)) + p - y, accent: /^[0-9a-f]{6}$/i.test(g.accentColorHex) ? g.accentColorHex : '64748b' }];
  });
  const all = [...notes, ...frames];
  if (!all.length) return { w: 0, h: 0, notes: [], frames: [] };
  const left = Math.min(...all.map((r) => r.x));
  const top = Math.min(...all.map((r) => r.y));
  return {
    w: Math.max(...all.map((r) => r.x + r.w)) - left,
    h: Math.max(...all.map((r) => r.y + r.h)) - top,
    notes: notes.map(({ id: _id, ...n }) => ({ ...n, x: n.x - left, y: n.y - top })),
    frames: frames.map((f) => ({ ...f, x: f.x - left, y: f.y - top })),
  };
}
