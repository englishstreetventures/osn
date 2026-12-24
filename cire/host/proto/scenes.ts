const uri = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
const wrap = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" preserveAspectRatio="xMidYMid slice">${body}</svg>`;

const chapelTrees = [40, 96, 150, 500, 560, 612]
  .map(
    (x, i) =>
      `<ellipse cx="${x}" cy="${286 - (i % 3) * 10}" rx="34" ry="${58 + (i % 2) * 14}" fill="${i % 2 ? "#5d7560" : "#4c6552"}"/>`,
  )
  .join("");
export const chapel = uri(
  wrap(
    `<rect width="640" height="400" fill="#dfe6e2"/><circle cx="470" cy="96" r="42" fill="#f6ecd2"/>${chapelTrees}<rect y="312" width="640" height="88" fill="#a9b58e"/><path d="M262 312V206l58-44 58 44v106z" fill="#efe6d6"/><path d="M250 214l70-56 70 56" fill="none" stroke="#8a5a44" stroke-width="12"/><path d="M308 158v-42h24v42z" fill="#efe6d6"/><path d="M302 118l18-34 18 34z" fill="#8a5a44"/><path d="M302 312v-52a18 18 0 0 1 36 0v52z" fill="#6b4636"/><circle cx="320" cy="212" r="11" fill="#c79a5b"/><path d="M296 400l12-88h24l12 88z" fill="#d9cbb0"/>`,
  ),
);

const lights = Array.from({ length: 15 }, (_, i) => {
  const x = 24 + i * 42;
  return `<circle cx="${x}" cy="${84 + Math.sin((i / 14) * Math.PI) * 34}" r="5" fill="#ffd98a"/>`;
}).join("");
export const boathouse = uri(
  wrap(
    `<rect width="640" height="230" fill="#38465e"/><rect y="150" width="640" height="80" fill="#a8685a"/><rect y="196" width="640" height="34" fill="#dc9a68"/><rect y="230" width="640" height="170" fill="#2c3b50"/><path d="M150 236v-74l100-46 100 46v74z" fill="#1d2838"/><path d="M168 236v-54h36v54zM222 236v-54h56v54zM296 236v-54h36v54z" fill="#ffcf85"/><path d="M130 236h400v10H130z" fill="#151e2b"/><path d="M160 246v46M260 246v52M360 246v46M460 246v52" stroke="#151e2b" stroke-width="7"/><path d="M168 262h36v70h-36zM222 262h56v92h-56zM296 262h36v70h-36z" fill="#ffcf85" opacity=".28"/><path d="M0 78q320 78 640 0" fill="none" stroke="#151e2b" stroke-width="2"/>${lights}`,
  ),
);
