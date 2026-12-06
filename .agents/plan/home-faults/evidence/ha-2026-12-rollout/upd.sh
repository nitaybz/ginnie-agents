#!/bin/bash
# usage: upd.sh hostsfile logfile  -> pulls and restarts ONLY the ginnie-home service; keeps the old image (no prune)
cd ~/st/hf/upd
while read n ip; do
  ( r=$(ssh -n -o BatchMode=yes -o ConnectTimeout=10 root@$ip 'C=/home/ginnie/ginnie-home/docker-compose.yml; old=$(docker inspect ginnie-home --format "{{.Image}}"); docker tag $old ginnie-home-rollback:pre-2026-12 2>/dev/null; for i in 1 2 3; do docker compose -f $C pull -q ginnie-home && break || sleep 15; done && docker compose -f $C up -d ginnie-home >/dev/null 2>&1; echo "old=${old:7:12} new=$(docker inspect ginnie-home --format "{{.Image}}" | cut -c8-19) run=$(docker inspect ginnie-home --format "{{.State.Running}}")"' 2>&1 | tail -1); echo "$(date +%H:%M:%S) $n $r" ) &
  sleep 1
done < "$1" >> "$2"
wait
