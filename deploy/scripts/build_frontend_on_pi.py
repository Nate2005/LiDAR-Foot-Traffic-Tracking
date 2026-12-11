#!/usr/bin/env python3

import argparse
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_DIR = SCRIPT_DIR.parents[1] / "frontend"

DIST_DIR = PROJECT_DIR / "dist"
NODE_MODULES = PROJECT_DIR / "node_modules"
LOCKFILE = PROJECT_DIR / "package-lock.json"

MIN_NODE_MAJOR = 22
DEFAULT_MAX_MEM_MB = 1024
NVM_DIR = Path(os.environ.get("NVM_DIR", Path.home() / ".nvm"))


def run(cmd, cwd=None, env=None):
    print("\nCommand:")
    print(" ".join(map(str, cmd)))
    subprocess.run(cmd, check=True, cwd=cwd, env=env)


def capture(cmd, env=None):
    result = subprocess.run(cmd, capture_output=True, text=True, env=env)
    return result.stdout.strip()


def parse_args():
    parser = argparse.ArgumentParser(description="Build the frontend.")
    parser.add_argument(
        "--max-mem",
        type=int,
        default=DEFAULT_MAX_MEM_MB,
        metavar="MB",
        help=f"Max V8 heap for Node/npm/Vite in MB (default: {DEFAULT_MAX_MEM_MB})",
    )
    args = parser.parse_args()
    if args.max_mem < 256:
        parser.error("--max-mem must be at least 256 MB")
    return args


def find_nvm_node_bin():
    """Return the bin dir of the newest nvm-installed Node, if any."""
    versions_dir = NVM_DIR / "versions" / "node"
    if not versions_dir.is_dir():
        return None
    candidates = sorted(
        (p for p in versions_dir.iterdir() if (p / "bin" / "node").exists()),
        key=lambda p: [int(x) for x in re.findall(r"\d+", p.name)],
        reverse=True,
    )
    return candidates[0] / "bin" if candidates else None


def build_env(max_mem_mb):
    """Prefer the nvm-managed Node on PATH and cap its heap size."""
    env = os.environ.copy()

    nvm_bin = find_nvm_node_bin()
    if nvm_bin:
        env["PATH"] = f"{nvm_bin}{os.pathsep}{env.get('PATH', '')}"

    # Keep any existing NODE_OPTIONS, replacing only an old max-old-space-size
    existing = re.sub(r"--max-old-space-size=\S+", "", env.get("NODE_OPTIONS", "")).strip()
    env["NODE_OPTIONS"] = f"{existing} --max-old-space-size={max_mem_mb}".strip()
    return env


def check_toolchain(env):
    node_version = capture(["node", "--version"], env=env)
    npm_version = capture(["npm", "--version"], env=env)
    print(f"Node: {node_version or 'not found'}")
    print(f"npm:  {npm_version or 'not found'}")
    print(f"NODE_OPTIONS: {env['NODE_OPTIONS']}")

    if not node_version or not npm_version:
        sys.exit("Node.js or npm not found on PATH. Install Node via nvm first.")

    major = int(node_version.lstrip("v").split(".")[0])
    if major < MIN_NODE_MAJOR:
        sys.exit(
            f"Node {node_version} is too old (need >= {MIN_NODE_MAJOR}). "
            "Run: nvm install --lts && nvm use --lts"
        )


def fix_bin_permissions():
    bin_dir = NODE_MODULES / ".bin"
    if not bin_dir.is_dir():
        return
    for item in bin_dir.iterdir():
        if item.exists():
            item.chmod(item.stat().st_mode | 0o111)


def main():
    args = parse_args()
    print(f"Project Directory: {PROJECT_DIR}")
    print(f"Memory limit: {args.max_mem} MB")

    if not PROJECT_DIR.is_dir():
        sys.exit(f"Frontend directory not found: {PROJECT_DIR}")

    env = build_env(args.max_mem)
    check_toolchain(env)

    # Clean build output only
    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)

    # Install dependencies as the normal user
    if LOCKFILE.exists():
        run(["npm", "ci"], cwd=PROJECT_DIR, env=env)
    else:
        run(["npm", "install"], cwd=PROJECT_DIR, env=env)

    fix_bin_permissions()

    run(["npm", "run", "build"], cwd=PROJECT_DIR, env=env)

    if not DIST_DIR.exists():
        raise FileNotFoundError(
            f"Build succeeded but {DIST_DIR} does not exist."
        )

    print("\nBuild complete.")
    print("\nNow deploy with:")
    print("sudo python3 deploy/scripts/deploy_frontend_on_pi.py")


if __name__ == "__main__":
    main()