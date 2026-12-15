import { formatLine, runPlan } from './app.ts';
import { serve } from './serve.ts';

const USAGE = 'usage: cli.ts plan [--media <dir>] | serve';

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === 'serve' && rest.length === 0) {
    await serve();
    return 0;
  }
  if (command !== 'plan') {
    console.error(USAGE);
    return 2;
  }
  let media: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--media' && rest[i + 1]) media = rest[++i];
    else {
      console.error(USAGE);
      return 2;
    }
  }
  const lines = await runPlan({ media });
  for (const l of lines) console.log(formatLine(l));
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e: unknown) => {
    console.error((e as Error).message);
    process.exitCode = 1;
  },
);
