import {
  Configuration,
  type FetchError,
  FrontendApi,
  LoginFlowFromJSON,
  type LogoutFlow,
  RecoveryFlowFromJSON,
  RegistrationFlowFromJSON,
  type ResponseError,
  type Session,
  SettingsFlowFromJSON,
  type UpdateLoginFlowBody,
  type UpdateRecoveryFlowBody,
  type UpdateRegistrationFlowBody,
  type UpdateSettingsFlowBody,
} from '@ory/client-fetch'

const configuration = new Configuration({
  basePath: 'https://kratos.example.test',
  credentials: 'include',
  headers: { Accept: 'application/json' },
})
const api = new FrontendApi(configuration)

const session: Promise<Session> = api.toSession()
const recovery = api.updateRecoveryFlowRaw({
  flow: 'synthetic-recovery-flow',
  updateRecoveryFlowBody: {
    method: 'code',
    code: 'synthetic-recovery-code',
    csrf_token: 'synthetic-csrf',
  } satisfies UpdateRecoveryFlowBody,
})
const settings = api.updateSettingsFlowRaw({
  flow: 'synthetic-settings-flow',
  updateSettingsFlowBody: {
    method: 'password',
    password: 'synthetic-password',
    csrf_token: 'synthetic-csrf',
  } satisfies UpdateSettingsFlowBody,
})
const loginBody: UpdateLoginFlowBody = {
  method: 'password',
  identifier: 'person@example.test',
  password: 'synthetic-password',
}
const registrationBody: UpdateRegistrationFlowBody = {
  method: 'password',
  traits: { email: 'person@example.test' },
  password: 'synthetic-password',
}
const logout: Promise<LogoutFlow> = api.createBrowserLogoutFlow()

void Promise.all([
  session,
  recovery.then(({ raw }) => raw),
  settings.then(({ raw }) => raw),
  api.updateLoginFlow({ flow: 'synthetic-login-flow', updateLoginFlowBody: loginBody }),
  api.updateRegistrationFlow({
    flow: 'synthetic-registration-flow',
    updateRegistrationFlowBody: registrationBody,
  }),
  logout.then(({ logout_token }) => api.updateLogoutFlow({ token: logout_token })),
])

LoginFlowFromJSON({})
RegistrationFlowFromJSON({})
RecoveryFlowFromJSON({})
SettingsFlowFromJSON({})

function acceptsSdkErrors(response: ResponseError, transport: FetchError): number {
  const status: number = response.response.status
  const name: 'FetchError' = transport.name
  return status + name.length
}

void acceptsSdkErrors
