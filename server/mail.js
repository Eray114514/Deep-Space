// The one letter that is ever sent: six digits, and nothing to click.
const WORDS = {
  true: { subject: (code) => `${code} 是你的深空登录验证码`, lead: '你的登录验证码', good: '十分钟内有效，只能用一次。', not: '如果不是你在登录，不用理会这封信。' },
  false: { subject: (code) => `${code} is your Deep Space sign-in code`, lead: 'Your sign-in code', good: 'It is good for ten minutes, and once.', not: 'If it was not you, there is nothing to do.' },
};
export function codeMail(code, chinese) {
  const { subject, lead, good, not } = WORDS[chinese];
  return { subject: subject(code), text: `${lead}: ${code}\n\n${good}\n${not}\n\nDEEP SPACE`,
    html: `<div style="background:#0d0f11;padding:40px 16px;font-family:-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif"><div style="max-width:420px;margin:0 auto;border-top:3px solid #e8eaeb;padding:26px 4px 0;color:#e8eaeb"><div style="font-size:12px;letter-spacing:3px;color:#a4aaad">DEEP SPACE</div><p style="margin:26px 0 8px;font-size:16px;color:#c9ced1">${lead}</p><div style="font-size:40px;letter-spacing:10px;font-weight:600;color:#ffffff">${code}</div><p style="margin:26px 0 0;font-size:14px;line-height:1.8;color:#a4aaad">${good}<br>${not}</p></div></div>` };
}
