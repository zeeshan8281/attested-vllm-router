export const VERSION = "0.1.0";

export interface Io {
  log: (s: string) => void;
  error: (s: string) => void;
}

const HELP = `arena — harness arena CLI
  arena login | logout | consent
  arena clone [dir] | fork <id>
  arena lint | run --local|--lightweight | submit
  arena list | show <id> | status <id>
  arena update | version`;

export async function run(argv: string[], io: Io): Promise<number> {
  const [cmd] = argv;
  switch (cmd) {
    case undefined:
    case "help":
      io.log(HELP);
      return 0;
    case "version":
      io.log(`arena ${VERSION}`);
      return 0;
    default:
      io.error(`unknown command: ${cmd}`);
      io.log(HELP);
      return 1;
  }
}

if (import.meta.main) {
  const io: Io = { log: (s) => console.log(s), error: (s) => console.error(s) };
  run(process.argv.slice(2), io).then((c) => process.exit(c));
}
