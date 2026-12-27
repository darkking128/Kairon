"""往本機 GreenMail（smtp 3025 / imap 3143）塞測試信。見 test/README.md"""
import imaplib
import smtplib
from email.message import EmailMessage


def mk(sub, frm, text, html=None, mid=None, ref=None, att=False):
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = frm, "me@test.local", sub
    m["Message-ID"] = mid or f"<{abs(hash(sub + frm))}@t>"
    if ref:
        m["In-Reply-To"] = m["References"] = ref
    m.set_content(text)
    if html:
        m.add_alternative(html, subtype="html")
    if att:
        m.add_attachment(b"hello attachment", maintype="application", subtype="octet-stream", filename="報告.txt")
    return m


with smtplib.SMTP("127.0.0.1", 3025) as s:
    s.send_message(mk("週末要不要打球", "Amy <amy@test.local>", "週六下午?", mid="<a1@t>"))
    s.send_message(mk("Re: 週末要不要打球", "Bob <bob@test.local>", "我可以", ref="<a1@t>"))
    s.send_message(mk("HTML 測試信", "Shop <shop@test.local>", "plain",
        '<h2>大特價</h2><img src="http://127.0.0.1:9/track.png">'
        '<img src=x onerror="top.document.title=\'PWNED\'"><script>top.document.title="PWNED"</script>'
        '<a href="https://example.com/">連結</a>'))
    s.send_message(mk("附件測試", "Carol <carol@test.local>", "看附件", att=True))

imap = imaplib.IMAP4("127.0.0.1", 3143)
imap.login("me", "secret")
for folder in ["Sent", "Trash", "Archive", "Junk"]:
    imap.create(folder)
imap.logout()
