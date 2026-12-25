#!/bin/bash

# https://fly.io/docs/app-guides/multiple-processes/

node /knzk/kernel/index.js &
node_pid=$!
nginx -g 'daemon off;' &
/usr/local/srs/objs/srs -c conf/knzklive.conf &

stop() {
  trap - TERM INT
  kill $(jobs -p) 2>/dev/null
  exit "$1"
}
trap 'stop 0' TERM INT

# どれか1つでも終了したら、コンテナごと終了して再起動に任せる
wait -n
code=$?
# 配信がなくなって自動停止するときは node が 0 で終了する
if kill -0 "$node_pid" 2>/dev/null; then
  echo 'nginx or srs exited unexpectedly' >&2
  code=1
fi
stop "$code"
