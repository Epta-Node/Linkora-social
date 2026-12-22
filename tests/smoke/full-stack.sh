#!/usr/bin/env bash
set -euo pipefail

# The integration runner boots its isolated compose stack, deploys the local
# contracts, and exercises the post, tip, and read flows with funded test users.
bash tests/integration/run_e2e.sh
