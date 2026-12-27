import './menu.js';
import { setupCalculator } from './form-tools.js';
import { dateTimeValue, finishConditions } from './finish-conditions.js';
import { formatDateTimeYMDHM, calcFinishFromTwoPoints, readIntLike } from './finish-time.js';
const form = document.getElementById("finish-form");

setupCalculator(form, "計算エラー: ", () => {
  const dt1 = dateTimeValue(document.getElementById("dt1"));
  const dt2 = dateTimeValue(document.getElementById("dt2"));
  const rem1 = readIntLike(document.getElementById("rem1").value);
  const rem2 = readIntLike(document.getElementById("rem2").value);

  const r = calcFinishFromTwoPoints(dt1, rem1, dt2, rem2);

  document.getElementById("outFinish").textContent =
    `${formatDateTimeYMDHM(r.finishDate)}`;

  document.getElementById("outRate").textContent =
    `${r.ratePerMin.toFixed(3)} paint/min`;

  document.getElementById("outPeople").textContent =
    `${r.people.toFixed(1)} 人`;

  document.getElementById("debug").textContent =
    [
      `日付1=${formatDateTimeYMDHM(r.t1)}  残ペイント1=${r.rem1}`,
      `日付2=${formatDateTimeYMDHM(r.t2)}  残ペイント2=${r.rem2}`,
      `2日付間の分数=${r.minutes}`,
      `ペイント差=${r.deltaRemaining}`,
      `毎分ペイント数=${r.ratePerMin}`,
      `一人が一分当たりに塗れる量=${r.onePersonRate}`,
      `人数=${r.people}`,
      `完成日=${formatDateTimeYMDHM(r.finishDate)}`
    ].join("\n");
}, finishConditions);
