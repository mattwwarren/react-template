import type { components } from '@/api/generated/types'

export const taskStatusChangedEvent = {
  type: 'task_status_changed',
  task_id: '11111111-1111-4111-8111-111111111111',
  task_name: '<redacted>',
  status: 'running',
  total_steps: null,
  completed_steps: 2,
  status_message: null,
  error_detail: null,
  tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
} satisfies components['schemas']['TaskStatusEvent']

export const taskProgressEvent = {
  type: 'task_progress',
  task_id: '22222222-2222-4222-8222-222222222222',
  completed_steps: 2,
  total_steps: 5,
  status_message: null,
} satisfies components['schemas']['TaskProgressEvent']

export const taskCompletedEvent = {
  type: 'task_completed',
  task_id: '33333333-3333-4333-8333-333333333333',
  task_name: '<redacted>',
  result_url: null,
  tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
} satisfies components['schemas']['TaskCompletedEvent']

export const taskFailedEvent = {
  type: 'task_failed',
  task_id: '44444444-4444-4444-8444-444444444444',
  task_name: '<redacted>',
  error_detail: '<redacted>',
  tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
} satisfies components['schemas']['TaskFailedEvent']
