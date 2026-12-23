#!/bin/bash
exec "$REAL_CHROME" --remote-debugging-port=9333 "$@"
