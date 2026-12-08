export const HELP = `selfhost — SelfHost Helper command-line tool

Usage:
  selfhost <command> [options]

Commands:
  status        Show whether the local daemon is running and its version
  pair          Show the one-time owner setup code of the local daemon
  tools         Show which tools the daemon found and which features they enable
                (--refresh checks again, e.g. after installing something)

The installed engine also has:
  install       Install it for you: it starts when you log in (no administrator needed)
  uninstall     Remove it, and stop it and its apps (their data stays)
  update        Update it to the newest release (--check only says if there is one)
  start         Start it in the background
  stop          Stop it (apps keep running)
  serve         Run it in this terminal

Options:
  -h, --help     Show this help
  -v, --version  Show the version
      --pipe     Path of the daemon pipe/socket (defaults to this user's local daemon)
`;
