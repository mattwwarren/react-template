// The message Copier prints after generating each profile, stated independently of copier.yaml.
const oryLocalMessage = 'Sign-in and invitation activation use local screens. Public signup is available only when local registration is enabled.'

export function startupBlock(profile, answers) {
  const prefix = [
    `Project ${answers.projectName} generated successfully!`,
    '',
    profile === 'demo' ? 'Demo profile' : 'Minimal profile',
    '  1. cd "' + answers.destination + '"',
    '  2. Run npm install if setup did not install dependencies.',
    '  3. Run npm run dev.',
  ]
  if (profile === 'demo') {
    prefix.push(
      `  4. Open http://localhost:${answers.port} and sign in to the protected demo.`,
      '',
      `Development sign-in provider: ${answers.provider}`,
      answers.provider === 'mock'
        ? 'Use the local mock sign-in form.'
        : answers.provider === 'ory'
        ? `For live sign-in, set the ory public configuration as described in CONFIGURATION-GUIDE.md; its SDK is already installed. ${answers.hostedUi === 'false' ? oryLocalMessage : "Sign-in uses Ory's hosted UI."} Configure production authentication separately.`
        : `For live sign-in, install the ${answers.provider} SDK and set its public configuration as described in CONFIGURATION-GUIDE.md. Configure production authentication separately.`,
      `MSW on npm run dev: ${answers.mocks === 'true' ? 'on' : 'off'}`,
      `Development API URL: ${answers.apiUrl}`,
      'Run npm run dev:mock to start MSW with seeded demo handlers.',
      'Run VITE_USE_MOCKS=false npm run dev to use the configured backend.',
    )
  } else {
    prefix.push(
      `  4. Open http://localhost:${answers.port} to see your public home page.`,
      '',
      'The home page requires no sign-in or backend.',
      `MSW on npm run dev: ${answers.mocks === 'true' ? 'on' : 'off'}`,
      'MSW starts with no API handlers. Add handlers in src/mocks/handlers/ as needed.',
      `Development API URL: ${answers.apiUrl}`,
      'Run npm run dev:mock to start MSW explicitly.',
      'Run VITE_USE_MOCKS=false npm run dev to start without MSW.',
    )
  }
  return prefix.join('\n')
}
