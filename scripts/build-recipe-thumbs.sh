#!/bin/sh
# Makes the small, fast version of every recipe photo that does not have one yet. Run from the repo root.
mkdir -p recipe-img/t
for f in recipe-img/*.jpg recipe-img/*.png recipe-img/*.webp; do
  [ -f "$f" ] || continue
  o="recipe-img/t/$(basename "${f%.*}").webp"
  [ "$o" -nt "$f" ] || convert "$f" -auto-orient -resize '480x480^' -gravity center -extent 480x480 -strip -quality 78 "$o"
done
