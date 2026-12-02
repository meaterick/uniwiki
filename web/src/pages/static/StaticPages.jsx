// 이용약관·개인정보처리방침·운영정책 초안, 문서 작성법, 오픈소스 라이선스, 404
// 법률 문서는 초안이다. [팀 결정 필요] 표시는 출시 전에 채워야 한다(docs/decisions.md 참고).
import { Link } from 'react-router';
import { REPORT_REASON_LABELS, URGENT_REPORT_REASONS } from '@uniwiki/shared';
import { useDocumentTitle } from '../../hooks.js';
import { MarkdownView } from '../../components/MarkdownView.jsx';
import licenses from '../../generated/licenses.json';

function DraftNotice() {
  return (
    <p className="notice" style={{ marginBottom: 24 }}>
      이 문서는 초안입니다. 정식 공개 전에 팀이 검토해 확정하며, <strong>[팀 결정 필요]</strong> 표시는 아직 정하지 않은 부분입니다.
    </p>
  );
}

function Page({ title, children }) {
  useDocumentTitle(title);
  return (
    <div className="container">
      <div className="page-head">
        <h1>{title}</h1>
      </div>
      <div className="sheet prose">{children}</div>
    </div>
  );
}

export function TermsPage() {
  return (
    <Page title="이용약관">
      <DraftNotice />
      <h2>제1조 목적</h2>
      <p>이 약관은 UniWiki(이하 &lsquo;서비스&rsquo;)가 제공하는 대학별 학교생활 정보 위키의 이용 조건을 정합니다.</p>
      <h2>제2조 회원 가입과 학생 인증</h2>
      <p>회원은 Google 계정으로 가입하며 이름·닉네임·대학을 입력합니다. 학생 인증을 마친 회원은 인증한 대학의 일반·교수 문서를 만들고 고칠 수 있습니다. 여러 대학을 각각 인증할 수 있습니다.</p>
      <p>다른 사람의 증빙을 쓰거나 내용을 고쳐 인증받으면 인증을 취소하고 이용을 제한할 수 있습니다.</p>
      <h2>제3조 게시물</h2>
      <p>회원이 쓴 문서와 그 수정 이력은 위키 기록으로 보관되며 탈퇴 후에도 남습니다. 작성자 표시는 닉네임으로 하고, 탈퇴하면 &lsquo;탈퇴한 회원&rsquo;으로 바뀝니다.</p>
      <p>게시물의 이용 허락 범위: [팀 결정 필요: 예) CC BY-SA 4.0으로 공개]</p>
      <h2>제4조 금지 행위와 운영 조치</h2>
      <p>
        <Link to="/policy">운영정책</Link>에서 정한 금지 행위를 하면 운영자가 해당 버전·문서·이미지를 숨길 수 있습니다. 신고 수만으로 게시물을 지우지 않으며, 조치할 때는 근거를 기록합니다. 누적 신고에 따른 계정 차단은 현재 시행하지 않습니다.
      </p>
      <h2>제5조 책임의 한계</h2>
      <p>문서 내용은 작성한 학생들의 의견과 경험이며 학교의 공식 입장이 아닙니다. 중요한 일정·규정은 학교 공식 안내를 함께 확인하세요.</p>
      <h2>제6조 문의</h2>
      <p>운영 문의: [팀 결정 필요: 문의 이메일]</p>
    </Page>
  );
}

export function PrivacyPage() {
  return (
    <Page title="개인정보처리방침">
      <DraftNotice />
      <h2>1. 수집하는 개인정보와 이용 목적</h2>
      <table>
        <thead>
          <tr>
            <th>구분</th>
            <th>항목</th>
            <th>목적</th>
            <th>보관 기간</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>가입(필수)</td>
            <td>이메일(Google 계정), Google 계정 고유 ID, 이름, 닉네임, 대학</td>
            <td>회원 식별, 학생 인증 대조, 작성자 표시(닉네임만 공개)</td>
            <td>탈퇴할 때까지</td>
          </tr>
          <tr>
            <td>학생 인증</td>
            <td>증빙 파일(재학·입학·졸업·휴학증명서, 합격증, 학생증), 신청 신분</td>
            <td>소속 대학과 이름 확인</td>
            <td>증빙 원본은 심사 결정 즉시 삭제, 심사하지 않으면 제출 14일 뒤 자동 삭제. 심사 결과·처리 시각·처리자는 탈퇴할 때까지</td>
          </tr>
          <tr>
            <td>자동 수집</td>
            <td>접속 IP, 브라우저 정보, 접속 시각, 로그인 쿠키</td>
            <td>부정 이용 방지, 장애 대응, 보안 감사</td>
            <td>[팀 결정 필요: 접속 기록 보관 기간, 예) 1년]</td>
          </tr>
        </tbody>
      </table>
      <p>나이·성별은 수집하지 않습니다. 만 14세 미만은 가입할 수 없습니다.</p>
      <h2>2. 증빙 파일 처리</h2>
      <p>증빙은 암호화해 공개 이미지와 분리된 곳에 보관하며 신청자 본인과 심사 운영자만 열람할 수 있습니다. 열람 기록을 남기고, 일반 데이터베이스 백업·로그에는 포함하지 않습니다. 이름과 학교명 외의 정보(학번, 생년월일, 사진 등)는 가리고 제출해도 됩니다.</p>
      <h2>3. 처리 위탁과 제3자 제공</h2>
      <p>서버는 Oracle Cloud Infrastructure([팀 결정 필요: 리전])에서 운영합니다. 로그인은 Google 계정 인증을 이용합니다. 법령에 따른 경우를 빼고 개인정보를 제3자에게 제공하지 않습니다.</p>
      <h2>4. 쿠키</h2>
      <p>로그인 유지에 필요한 쿠키만 씁니다. 광고·추적 쿠키는 쓰지 않습니다. 문서에 넣은 YouTube 영상은 개인정보 보호 강화 모드(youtube-nocookie.com)로 불러옵니다.</p>
      <h2>5. 이용자의 권리</h2>
      <p>내 계정에서 닉네임을 바꾸고, 인증 신청을 취소하고, 탈퇴할 수 있습니다. 탈퇴하면 이름·이메일을 지우고 심사 중인 증빙을 바로 삭제합니다. 그 밖의 열람·정정·삭제 요청은 아래 책임자에게 연락하세요.</p>
      <h2>6. 개인정보 보호책임자</h2>
      <p>[팀 결정 필요: 이름, 연락처]</p>
    </Page>
  );
}

export function PolicyPage() {
  return (
    <Page title="운영정책">
      <DraftNotice />
      <h2>1조 문서 작성 원칙</h2>
      <p>학교생활에 도움이 되는 정보를 사실 위주로 씁니다. 교수 문서는 수업·연구 등 공적인 활동만 다루고, 외모·사생활·확인되지 않은 소문은 쓰지 않습니다.</p>
      <h2>2조 개인정보</h2>
      <p>다른 사람의 실명, 연락처, 학번, 사진, 주소 등 개인을 알아볼 수 있는 정보를 쓰지 않습니다. 학교 공식 페이지에 공개된 교직원 연락처는 예외입니다.</p>
      <h2>3조 명예훼손·권리침해</h2>
      <p>특정인을 비방하거나 사실이 아닌 내용으로 명예를 훼손하지 않습니다.</p>
      <h2>4조 욕설·비하·혐오</h2>
      <p>욕설이 들어간 저장본은 자동으로 작성자만 볼 수 있게 되며, 고쳐서 다시 저장하면 공개됩니다.</p>
      <h2>5조 그 밖의 금지 행위</h2>
      <p>허위 정보, 광고·도배, 저작권 침해, 음란·불법 정보를 올리지 않습니다.</p>
      <h2>6조 신고와 처리</h2>
      <ul>
        <li>학생 인증을 마친 회원은 어느 대학 문서든 공개된 버전을 신고할 수 있습니다. 같은 회원이 같은 버전을 여러 번 신고해도 한 번으로 셉니다.</li>
        <li>서로 다른 회원의 신고가 3건 모이면 운영자 검토 목록에 올라갑니다.</li>
        <li>
          {URGENT_REPORT_REASONS.map((code) => REPORT_REASON_LABELS[code]).join(', ')} 사유는 1건만 들어와도 바로 &lsquo;긴급&rsquo;으로 검토합니다.
        </li>
        <li>신고 수만으로 게시물을 지우지 않습니다. 운영자가 이 정책에 따라 버전 숨김, 문서 전체 숨김, 이미지 숨김을 결정하고 근거를 기록합니다.</li>
        <li>현재 공개 버전을 숨기면 숨기지 않은 직전 공개 버전이 보입니다.</li>
      </ul>
    </Page>
  );
}

const EXAMPLE = `## 이용 시간
- 평일 **09:00~22:00**
- 시험기간에는 24시간 운영

## 위치
정문에서 [[학생회관]] 지나 오른쪽 건물입니다.
자세한 안내는 [학교 홈페이지](https://www.example.ac.kr)에서 볼 수 있어요.

| 층 | 시설 |
| --- | --- |
| 1층 | 대출·반납 |
| 2층 | 열람실 |

> 좌석 예약은 앱에서 합니다.

## 개강 전 할 일
- [x] 수강 신청
- [ ] 학생증 발급

https://www.youtube.com/watch?v=dQw4w9WgXcQ`;

export function MarkdownHelpPage() {
  useDocumentTitle('문서 작성법');
  return (
    <div className="container">
      <div className="page-head">
        <h1>문서 작성법</h1>
        <p>
          편집 화면의 <strong>편집기</strong>에서는 워드처럼 도구 모음으로 서식을 넣으면 되고, Markdown을 몰라도 됩니다. 문서는 Markdown으로
          저장되며, &lsquo;Markdown&rsquo; 탭에서 직접 쓸 수도 있어요. 왼쪽처럼 쓰면 오른쪽처럼 보입니다.
        </p>
      </div>
      <div className="grid-2">
        <pre className="sheet" style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono)', fontSize: '0.92rem' }}>
          {EXAMPLE}
        </pre>
        <div className="sheet">
          <MarkdownView markdown={EXAMPLE} universitySlug="example" />
        </div>
      </div>
      <div className="sheet prose" style={{ marginTop: 20 }}>
        <h2>알아 두면 좋은 규칙</h2>
        <ul>
          <li>
            <code>[[문서 제목]]</code>은 같은 대학의 다른 문서로 이어지는 링크가 됩니다. <code>[[문서 제목|보일 글자]]</code>로 보이는 글자를 바꿀 수 있어요.
            편집기에서는 &lsquo;문서 링크&rsquo; 버튼을 쓰거나, 링크를 넣을 때 주소를 비워 두면 자동으로 만들어집니다.
          </li>
          <li>링크 주소에는 한글을 그대로 쓸 수 있어요. 예: https://ko.wikipedia.org/wiki/대학교</li>
          <li>
            <code>- [ ] 할 일</code>, <code>- [x] 한 일</code>은 할 일 목록(체크 상자)이 됩니다. 편집기에서는 &lsquo;할 일 목록&rsquo; 버튼을 누르고
            체크 상자를 눌러 표시해요.
          </li>
          <li>
            편집기에서는 굵게 버튼을 누르고 입력하면 글자가 바로 굵게 들어가요. <code>**굵게**</code>, <code>## 제목</code>, <code>- 목록</code>,{' '}
            <code>[ ] 할 일</code>처럼 Markdown으로 쳐도 바로 서식이 되고, Markdown 글을 붙여 넣어도 서식으로 바뀝니다. 단축키: Ctrl(⌘)+S 저장,
            Ctrl+K 링크, Ctrl+B 굵게, Ctrl+I 기울임.
          </li>
          <li>이미지는 편집기의 &lsquo;이미지&rsquo; 버튼, 붙여넣기, 끌어놓기로 올립니다. 서버가 크기를 줄이고 사진 속 위치 정보 같은 메타데이터를 지웁니다. 다른 사이트의 이미지 주소는 링크로만 보입니다.</li>
          <li>YouTube 영상 주소를 한 줄에 단독으로 쓰면 영상 플레이어가 됩니다. 다른 영상 서비스 주소는 링크로 보입니다.</li>
          <li>HTML 태그는 쓸 수 없고 글자 그대로 보입니다.</li>
          <li>편집 중인 내용은 이 브라우저에 7일 동안 임시 저장됩니다.</li>
        </ul>
      </div>
    </div>
  );
}

export function LicensesPage() {
  useDocumentTitle('오픈소스 라이선스');
  return (
    <div className="container">
      <div className="page-head">
        <h1>오픈소스 라이선스</h1>
        <p>UniWiki는 아래 오픈소스 소프트웨어와 글꼴을 사용합니다. 전체 고지문은 저장소의 THIRD_PARTY_LICENSES.md에 있습니다.</p>
      </div>
      <div className="sheet prose">
        <table>
          <thead>
            <tr>
              <th>이름</th>
              <th>버전</th>
              <th>라이선스</th>
            </tr>
          </thead>
          <tbody>
            {licenses.map((item) => (
              <tr key={item.name}>
                <td>{item.homepage ? <a href={item.homepage} rel="noopener noreferrer">{item.name}</a> : item.name}</td>
                <td>{item.version}</td>
                <td>{item.license}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NotFoundPage() {
  useDocumentTitle('찾을 수 없음');
  return (
    <div className="container narrow">
      <div className="page-head">
        <h1>페이지를 찾을 수 없습니다</h1>
        <p>주소가 바뀌었거나 없는 페이지예요.</p>
      </div>
      <div className="btn-row">
        <Link className="btn btn--primary" to="/">
          처음으로
        </Link>
        <Link className="btn" to="/search">
          문서 검색
        </Link>
      </div>
    </div>
  );
}
