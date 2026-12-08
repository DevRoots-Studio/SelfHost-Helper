export const HELP = `selfhost — SelfHost Helper command-line tool

Usage:
  selfhost <command> [options]

Commands:
  serve         Run the engine (the installed engine; the Node build runs dist/main.js)
  status        Show whether the local daemon is running and its version
  pair          Show the one-time owner setup code of the local daemon
  tools         Show which tools the daemon found and which features they enable
                (--refresh checks again, e.g. after installing something)

Options:
  -h, --help     Show this help
  -v, --version  Show the version
      --pipe     Path of the daemon pipe/socket (defaults to this user's local daemon)
`;
