import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { htmlToPlainText, maskSecrets, opFormattableToText, rawToPlainText } from '../../src/integrations/openproject/rich-text';

describe('OpenProject rich text → plain text', () => {
  it('prefers rendered HTML and keeps paragraphs, bullets and mentions readable', () => {
    const text = opFormattableToText({
      raw: 'ignored',
      html: '<p><strong>Fix</strong> push &gt; merge</p><ul><li>one</li><li>two</li></ul><p>see <mention class="mention" data-id="1">#20462</mention></p><figure><img src="/api/v3/attachments/1/content"></figure>',
    });
    assert.equal(text, 'Fix push > merge\n\n• one\n• two\n\nsee #20462\n[รูปภาพ]');
  });

  it('cleans raw markdown when no HTML is given', () => {
    const text = rawToPlainText(
      '**(หากแก้ไขเรียบร้อย push &gt; Merge)**\n\\*\\*note\\*\\* <mention class="mention" data-id="20462" data-text="#20462">#20462</mention>\n[https://a.example/x](https://a.example/x)',
    );
    assert.equal(text, '(หากแก้ไขเรียบร้อย push > Merge)\n**note** #20462\nhttps://a.example/x');
  });

  it('handles strings, nulls and scripts', () => {
    assert.equal(opFormattableToText(null), '');
    assert.equal(opFormattableToText('plain'), 'plain');
    assert.equal(htmlToPlainText('<p>a</p><script>alert(1)</script><p>b&nbsp;c</p>'), 'a\nb c');
  });

  it('hides passwords, secrets and tokens', () => {
    const text = maskSecrets(
      'user: myhr\npass: abc@2024\nPassword = X1 / Y2\nรหัสผ่าน: 1234\napi_key: k-1\nBypass: keep\nServer IP : 10.0.0.1',
    );
    assert.equal(
      text,
      'user: myhr\npass: •••••• (ซ่อนโดยระบบ)\nPassword = •••••• (ซ่อนโดยระบบ)\nรหัสผ่าน: •••••• (ซ่อนโดยระบบ)\napi_key: •••••• (ซ่อนโดยระบบ)\nBypass: keep\nServer IP : 10.0.0.1',
    );
  });
  it('hides a password written on the line after its label', () => {
    assert.equal(maskSecrets('VPN Password:\n\nvpn-1234\nnext'), 'VPN Password:\n\n•••••• (ซ่อนโดยระบบ)\nnext');
    assert.equal(maskSecrets('Password: '), 'Password: ', 'a label with nothing after it is left as is');
  });
});
