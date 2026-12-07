import { expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG } from '../hooks/constants'
import * as fmt from '../hooks/format'

test('email is user-wide, the rest is per repo', async () => {
  const { user, repo } = fmt.splitConfig({ ...DEFAULT_CONFIG, email: 'a@b.c', labels: ['x'] })
  expect(user).toEqual({ email: 'a@b.c' })
  expect(repo.labels).toEqual(['x'])
  expect('email' in repo).toBe(false)
})

test('usage bars switch colour at 60% and 85%', async () => {
  expect(fmt.levelColor(42)).toBe('success')
  expect(fmt.levelColor(60)).toBe('warning')
  expect(fmt.levelColor(90)).toBe('error')
  expect(fmt.bar(50)).toBe('█████░░░░░')
})

test('usage snapshot keeps rate limits and context only', async () => {
  const snapshot = fmt.toUsageSnapshot({
    startedAt: 0,
    context: { window: 200_000, percent: 61 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 42 }],
    cost: { usd: 18.2 },
  })
  expect(snapshot.fiveHour?.percent).toBe(42)
  expect('onDemand' in snapshot).toBe(false)
  expect(snapshot.context?.label).toBe('61%')
  expect(snapshot.weekly).toBe(undefined)
})

test('commit messages lose attribution lines', async () => {
  const message = fmt.stripAttribution('PROJ-1: Fix fee\n\nCo-Authored-By: Claude <noreply@anthropic.com>')
  expect(message).toBe('PROJ-1: Fix fee')
})

test('only touched files git still lists are kept', async () => {
  const files = ['C:\\repo\\src\\a.ts', 'C:\\repo\\src\\b.ts']
  expect(fmt.filterDirty(files, ' M src/a.ts\n')).toEqual(['C:\\repo\\src\\a.ts'])
})

test('porcelain -z entries keep leading-space codes and skip rename sources', async () => {
  const output = ' M src/a.ts\0?? new dir/b.md\0R  c.ts\0old-c.ts\0 D gone.ts\0'
  expect(fmt.parsePorcelainZ(output)).toEqual([
    { path: 'src/a.ts', isDeleted: false },
    { path: 'new dir/b.md', isDeleted: false },
    { path: 'c.ts', isDeleted: false },
    { path: 'gone.ts', isDeleted: true },
  ])
})

test('a turn changes files that became dirty or whose content changed', async () => {
  const before = { '/r/a.ts': 'h1', '/r/b.ts': 'h2' }
  const after = { '/r/a.ts': 'h1', '/r/b.ts': 'h3', '/r/c.ts': 'h4' }
  expect(fmt.changedSince(before, after)).toEqual(['/r/b.ts', '/r/c.ts'])
})

test('plan copies are named <TICKET>-<name>.md beside the original', async () => {
  const path = 'C:\\Users\\me\\.claude\\plans\\sleepy-otter.md'
  expect(fmt.namedPlanPath(path, 'PROJ-1234', fmt.slugify('Refund Fee Fix!'))).toBe(
    'C:\\Users\\me\\.claude\\plans/PROJ-1234-refund-fee-fix.md',
  )
  expect(fmt.headingSlug('# Plan: Fix refund double count\n...')).toBe('fix-refund-double-count')
})

test('ticket update reads labels, field ids and account ids from connector replies', async () => {
  const issue = JSON.stringify({
    fields: { labels: ['a'] },
    editmeta: { fields: { customfield_1: { name: 'Developed By' }, labels: { name: 'Labels' } } },
  })
  expect(fmt.parseIssueLabels(issue)).toEqual(['a'])
  expect(fmt.parseEditFieldId(issue, 'Developed by')).toBe('customfield_1')
  const cutOff = '{"editmeta":{"fields":{"customfield_10715":{"required":false,"name":"Developed by","key":"customfield_10715","oper'
  expect(fmt.parseEditFieldId(cutOff, 'Developed by')).toBe('customfield_10715')
  expect(fmt.parseEditFieldId('{"customFields":{"Developed by":{"id":"customfield_7","va', 'Developed by')).toBe('customfield_7')
  expect(fmt.parseEditFieldId('{"fields":{}}', 'Developed by')).toBeUndefined()
  const page = JSON.stringify({ data: { fields: [{ fieldId: 'summary', name: 'Summary' }, { fieldId: 'customfield_10715', name: 'Developed by' }] } })
  expect(fmt.parseFieldListPage(page, 'developed by')).toEqual({ id: 'customfield_10715', count: 2 })
  expect(fmt.parseFieldListPage('{"data":{"fields":[]}}', 'Developed by')).toEqual({ id: undefined, count: 0 })
  expect(fmt.parseIssueTypeId('{"issues":{"nodes":[{"fields":{"issuetype":{"id":"10006","name":"Bug"}}}]}}')).toBe('10006')
  expect(fmt.missingLabels(['a'], ['a', 'b', 'b'])).toEqual(['b'])
  const users = JSON.stringify([{ accountId: 'x', emailAddress: 'z@q' }, { accountId: 'y', emailAddress: 'A@b.c' }])
  expect(fmt.parseAccountId(users, 'a@b.c')).toBe('y')
})

test('prompts use the bundled, plugin-namespaced skills', async () => {
  expect(fmt.writeAcPrompt('PROJ-1').includes('jira-devflow:write-acceptance-criteria skill')).toBe(true)
})

test('labels and commit subject/body round-trip through single-line inputs', async () => {
  expect(fmt.parseLabels(' a, b ,,c ')).toEqual(['a', 'b', 'c'])
  expect(fmt.labelsText(['a', 'b'])).toBe('a, b')
  expect(fmt.splitMessage('PROJ-1: Fix fee\n\nAdd tests')).toEqual({ subject: 'PROJ-1: Fix fee', body: 'Add tests' })
  expect(fmt.joinMessage('PROJ-1: Fix fee', 'Add tests')).toBe('PROJ-1: Fix fee\nAdd tests')
  expect(fmt.joinMessage('PROJ-1: Fix fee', ' ')).toBe('PROJ-1: Fix fee')
})

test('project statuses and transitions parse from connector JSON', async () => {
  const search = JSON.stringify({ issues: [{ fields: { status: { name: 'To Do' } } }, { fields: { status: { name: 'Dev Review' } } }] })
  expect(fmt.parseStatusNames(search)).toEqual(['To Do', 'Dev Review'])
  const listed = `Result: ${JSON.stringify({ transitions: [{ id: 11, name: 'Start', to: { name: 'In Dev', statusCategory: { key: 'indeterminate' } } }] })}`
  expect(fmt.parseTransitions(listed)).toEqual([{ id: '11', name: 'Start', to: 'In Dev', category: 'indeterminate' }])
  const log = JSON.stringify({ changelog: { histories: [{ items: [{ field: 'status', fromString: 'To Do', toString: 'In Dev' }] }] } })
  expect(fmt.parseChangelogEdges(log)).toEqual([['To Do', 'In Dev']])
})

test('Atlassian connector v1 and v2 are both supported, v2 preferred', async () => {
  const v1 = 'mcp__claude_ai_Atlassian__getJiraIssue'
  const v2 = 'mcp__claude_ai_Atlassian_MCP__getJiraIssue'
  expect(fmt.atlassianVersion(['Read', v1])).toBe('v1')
  expect(fmt.atlassianVersion([v1, v2])).toBe('v2')
  expect(fmt.atlassianVersion(['Read'])).toBe(undefined)
  const issue = { cloudId: 'c', issueIdOrKey: 'P-1', fields: ['status'] }
  expect(fmt.atlassianRequest('v1', 'getJiraIssue', issue)).toEqual({ tool: v1, input: issue })
  expect(fmt.atlassianRequest('v2', 'getJiraIssue', issue)).toEqual({ tool: v2, input: issue })
  expect(fmt.atlassianRequest('v2', 'getJiraIssue', { ...issue, expand: 'editmeta' }).input.view).toBe('full')
  expect(fmt.atlassianRequest('v2', 'getTransitionsForJiraIssue', { cloudId: 'c', issueIdOrKey: 'P-1' })).toEqual({
    tool: 'mcp__claude_ai_Atlassian_MCP__executeRead',
    input: { name: 'listJiraIssueTransitions', cloudId: 'c', inputs: { issueIdOrKey: 'P-1' } },
  })
  expect(fmt.atlassianRequest('v2', 'lookupJiraAccountId', { cloudId: 'c', searchString: 'a@b.c' }).input).toEqual({
    name: 'lookupJiraAccountId',
    cloudId: 'c',
    inputs: { query: 'a@b.c' },
  })
  expect(fmt.atlassianRequest('v2', 'transitionJiraIssue', { cloudId: 'c', issueIdOrKey: 'P-1', transition: { id: 7 } }).input).toEqual({
    cloudId: 'c',
    issueIdOrKey: 'P-1',
    transitionId: '7',
  })
  expect(fmt.atlassianRequest('v2', 'addCommentToJiraIssue', { cloudId: 'c' }).tool).toBe('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment')
  // v2 wraps replies in { data } / { issues: { nodes } }; parsers walk any nesting.
  expect(fmt.parseCloudId('{"data":{"resources":[{"cloudId":"2b0fc1d5-ab1f-4b9e-af3b-8017400d9957"}]}}')).toBe('2b0fc1d5-ab1f-4b9e-af3b-8017400d9957')
  const listed = JSON.stringify({ data: { transitions: [{ id: '2', name: 'Start', to: { name: 'Dev', statusCategory: { key: 'indeterminate' } } }] } })
  expect(fmt.parseTransitions(listed)).toEqual([{ id: '2', name: 'Start', to: 'Dev', category: 'indeterminate' }])
  expect(fmt.parseIssueLabels(JSON.stringify({ issues: { nodes: [{ fields: { labels: ['x'] } }] } }))).toEqual(['x'])
  expect(fmt.parseAccountId(JSON.stringify({ data: [{ accountId: 'u1', emailAddress: 'a@b.c' }] }), 'a@b.c')).toBe('u1')
})

test('multi-step transitions follow the learned route, else explore', async () => {
  const edges = { 'To Do': ['In Dev'], 'In Dev': ['Code Review'], 'Code Review': ['QA'] }
  expect(fmt.findPath(edges, 'To Do', 'qa')).toEqual(['In Dev', 'Code Review', 'QA'])
  const t = (to: string, category = 'indeterminate') => ({ id: to, name: to, to, category })
  expect(fmt.pickTransition([t('Done', 'done'), t('In Dev')], edges, 'QA', ['To Do'])?.to).toBe('In Dev')
  expect(fmt.pickTransition([t('Done', 'done'), t('Blocked')], {}, 'QA', ['To Do'])?.to).toBe('Blocked')
  expect(fmt.pickTransition([t('To Do')], {}, 'QA', ['To Do'])).toBe(undefined)
})

test('status dropdown uses project statuses and keeps the saved one', async () => {
  expect(fmt.statusOptions(['To Do', 'QA'], 'qa', ['X'])).toEqual(['To Do', 'QA'])
  expect(fmt.statusOptions(['To Do'], 'Ready for QA', ['X'])).toEqual(['Ready for QA', 'To Do'])
  expect(fmt.statusOptions([], 'X', ['X', 'Y'])).toEqual(['X', 'Y'])
})

const guardNow = Date.parse('2026-11-06T10:00:00Z')
const soon = '2026-11-06T12:00:00Z'
const later = '2026-11-10T00:00:00Z'
const config = { isEnabled: true, fiveHour: 95, weekly: 97, onDemandUsd: 0, handoffDir: '', priority: 'percent' as const }

test('guard trips on the window past its threshold, ignoring past resets and quieted windows', () => {
  const limits = [
    { kind: 'five_hour', percentUsed: 96, resetsAt: soon },
    { kind: 'seven_day', percentUsed: 50, resetsAt: later },
    { kind: 'five_hour', percentUsed: 99, resetsAt: '2026-11-06T09:00:00Z' },
  ]
  expect(fmt.guardTrip(fmt.watchedLimits(limits, guardNow, null), config)).toEqual({ kind: 'five_hour', resetsAt: soon, reason: '5h 96%' })
  expect(fmt.guardTrip(fmt.watchedLimits(limits, guardNow, soon), config)).toBeUndefined()
})

test('credits parse from extra_usage and show as used/limit', () => {
  const body = JSON.stringify({ extra_usage: { is_enabled: true, monthly_limit: 15000, used_credits: 2546, decimal_places: 2 } })
  const credits = fmt.parseCredits(body)
  expect(credits).toEqual({ used: 25.46, limit: 150 })
  const snapshot = fmt.toUsageSnapshot({ startedAt: 0, context: { window: 1, percent: 0 }, rateLimits: [] }, credits)
  expect(snapshot.credits?.label).toBe('25.46/150')
  expect(fmt.parseCredits('{}')).toBe(undefined)
  expect(fmt.parseCredits(JSON.stringify({ extra_usage: { is_enabled: false, monthly_limit: 1 } }))).toBe(undefined)
})

test('guard on-demand budget counts spend from the spill', () => {
  const [full] = fmt.watchedLimits([{ kind: 'seven_day', percentUsed: 100, resetsAt: later }], guardNow, null)
  expect(fmt.overBudget(full!, 2, 4, 5)).toBeUndefined()
  expect(fmt.overBudget(full!, 2, 7.5, 5)?.reason).toBe('$5.50 of Usage Credits')
})

test('guard parses inputs and names handoffs', () => {
  expect(fmt.parseNumber('90%', 95, 100)).toBe(90)
  expect(fmt.parseNumber('abc', 95, 100)).toBe(95)
  expect(fmt.parseNumber('150', 95, 100)).toBe(95)
  expect(fmt.defaultHandoffDir('C:/repo/')).toBe('C:/repo/.claude/handoffs')
  expect(fmt.handoffFileName('PAY-1', guardNow)).toBe('handoff-PAY-1-2026-11-06-10-00.md')
})
