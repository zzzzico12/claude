// pnpm data で JPL Horizons から作ったファイル（手で直さない）
import type { Milestone } from "./track.js";

export const MILESTONES: Milestone[] = [
 {
  "craft": "voyager1",
  "body": 599,
  "time": "1979-03-05T12:09Z",
  "km": 348487
 },
 {
  "craft": "voyager1",
  "body": 699,
  "time": "1980-11-12T23:50Z",
  "km": 184083
 },
 {
  "craft": "voyager2",
  "body": 599,
  "time": "1979-07-09T22:30Z",
  "km": 721375
 },
 {
  "craft": "voyager2",
  "body": 699,
  "time": "1981-08-26T03:20Z",
  "km": 160787
 },
 {
  "craft": "voyager2",
  "body": 799,
  "time": "1986-01-24T18:00Z",
  "km": 107154
 },
 {
  "craft": "voyager2",
  "body": 899,
  "time": "1989-08-25T04:00Z",
  "km": 29599
 },
 {
  "craft": "newhorizons",
  "body": 599,
  "time": "2007-02-28T05:39Z",
  "km": 2304512
 },
 {
  "craft": "newhorizons",
  "body": 999,
  "time": "2015-07-14T11:50Z",
  "km": 13680
 },
 {
  "craft": "hayabusa2",
  "body": 399,
  "time": "2015-12-03T10:09Z",
  "km": 9532
 },
 {
  "craft": "hayabusa2",
  "body": 399,
  "time": "2020-12-05T17:30Z",
  "km": 6916
 },
 {
  "craft": "parker",
  "body": 299,
  "time": "2018-10-03T08:50Z",
  "km": 10528
 },
 {
  "craft": "parker",
  "body": 299,
  "time": "2019-12-26T18:20Z",
  "km": 10760
 },
 {
  "craft": "parker",
  "body": 299,
  "time": "2020-07-11T03:20Z",
  "km": 9765
 },
 {
  "craft": "parker",
  "body": 299,
  "time": "2021-02-20T20:10Z",
  "km": 9522
 },
 {
  "craft": "parker",
  "body": 299,
  "time": "2021-10-16T09:29Z",
  "km": 10253
 },
 {
  "craft": "parker",
  "body": 299,
  "time": "2023-08-21T12:00Z",
  "km": 11583
 },
 {
  "craft": "parker",
  "body": 299,
  "time": "2024-11-06T18:40Z",
  "km": 9456
 },
 {
  "craft": "parker",
  "body": 10,
  "time": "2024-12-24T11:39Z",
  "km": 6862580
 }
];
export const EVENTS: { craft: string; kind: "lightday" | "au"; value: number; time: string }[] = [
 {
  "craft": "voyager1",
  "kind": "lightday",
  "value": 1,
  "time": "2026-11-18"
 },
 {
  "craft": "voyager1",
  "kind": "au",
  "value": 100,
  "time": "2006-08-15"
 },
 {
  "craft": "voyager1",
  "kind": "au",
  "value": 150,
  "time": "2020-08-05"
 },
 {
  "craft": "voyager1",
  "kind": "au",
  "value": 200,
  "time": "2034-08-24"
 },
 {
  "craft": "voyager2",
  "kind": "lightday",
  "value": 1,
  "time": "2035-11-01"
 },
 {
  "craft": "voyager2",
  "kind": "au",
  "value": 100,
  "time": "2012-11-03"
 },
 {
  "craft": "voyager2",
  "kind": "au",
  "value": 150,
  "time": "2028-08-11"
 },
 {
  "craft": "newhorizons",
  "kind": "au",
  "value": 100,
  "time": "2038-12-03"
 }
];
export const FETCHED_AT = "2026-11-29T00:21:15.143Z";
