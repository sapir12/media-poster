import { formatLine, runPlan } from './app.ts';

const USAGE = 'usage: cli.ts plan [--media <dir>]';

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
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
