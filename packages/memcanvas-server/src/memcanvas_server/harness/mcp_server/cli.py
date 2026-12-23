"""Run the built-in MemHarness MCP server on stdio."""

import argparse
import sys
from io import TextIOWrapper

from .server import HarnessMCPServer


def main(argv=None):
    for stream in (sys.stdin, sys.stdout):
        if isinstance(stream, TextIOWrapper):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", "--workspace-dir", required=True)
    parser.add_argument("--actor-id", default="mcp_agent")
    args = parser.parse_args(argv)
    server = HarnessMCPServer.from_workspace_dir(args.workspace, actor_id=args.actor_id)
    with server.workspace:
        server.run_stdio()


if __name__ == "__main__":
    main()
