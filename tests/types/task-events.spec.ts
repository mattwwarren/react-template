// Acceptance criteria: hook callbacks use generated payloads, event tags stay literal,
// and lastEvent exposes the generated four-event union or null.
import type { components } from '../../src/api/generated/types'
import type { useTaskEvents } from '../../src/realtime/useTaskEvents'

type Options = NonNullable<Parameters<typeof useTaskEvents>[0]>
type StatusCallback = Parameters<NonNullable<Options['onStatusChange']>>[0]
type ProgressCallback = Parameters<NonNullable<Options['onProgress']>>[0]
type CompletedCallback = Parameters<NonNullable<Options['onCompleted']>>[0]
type FailedCallback = Parameters<NonNullable<Options['onFailed']>>[0]

type TaskStatusEvent = components['schemas']['TaskStatusEvent']
type TaskProgressEvent = components['schemas']['TaskProgressEvent']
type TaskCompletedEvent = components['schemas']['TaskCompletedEvent']
type TaskFailedEvent = components['schemas']['TaskFailedEvent']

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
    ? true
    : false
type Assert<Condition extends true> = Condition

type LastEvent = ReturnType<typeof useTaskEvents>['lastEvent']

export type TaskEventsContractAssertions = [
  Assert<Equal<StatusCallback, TaskStatusEvent>>,
  Assert<Equal<ProgressCallback, TaskProgressEvent>>,
  Assert<Equal<CompletedCallback, TaskCompletedEvent>>,
  Assert<Equal<FailedCallback, TaskFailedEvent>>,
  Assert<Equal<TaskStatusEvent['type'], 'task_status_changed'>>,
  Assert<Equal<TaskProgressEvent['type'], 'task_progress'>>,
  Assert<Equal<TaskCompletedEvent['type'], 'task_completed'>>,
  Assert<Equal<TaskFailedEvent['type'], 'task_failed'>>,
  Assert<Equal<TaskStatusEvent['task_id'], string>>,
  Assert<Equal<TaskProgressEvent['task_id'], string>>,
  Assert<Equal<TaskCompletedEvent['task_id'], string>>,
  Assert<Equal<TaskFailedEvent['task_id'], string>>,
  Assert<
    Equal<
      LastEvent,
      TaskStatusEvent | TaskProgressEvent | TaskCompletedEvent | TaskFailedEvent | null
    >
  >,
]
