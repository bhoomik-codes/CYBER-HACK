import { useEffect, useRef, useState } from 'react';
import { api, MAX_CLIP_BYTES, type Analysis, type AuthUser, type Candidate, type Clip, type FaceEnhancement, formatDuration, formatBytes } from './api';
import { useLocale } from './i18n';
import FrameInspector from './FrameInspector';
import CrossCameraFaceReview, { TrackFacePicture } from './FaceEnhancement';
import '@fontsource/noto-sans/400.css';
import '@fontsource/noto-sans/700.css';
import '@fontsource/noto-sans-devanagari/400.css';
import '@fontsource/noto-sans-devanagari/700.css';
import './guided.css';

const steps = ['प्रवेश', 'नया मामला', 'वीडियो अपलोड', 'फ़ाइल जाँच', 'लेन-देन', 'जाँच', 'व्यक्ति चुनें', 'बेहतर चित्र', 'अन्य क्लिप', 'साक्ष्य पत्र'];
const guideLabels: Record<string, [string, string]> = {
  'Naya case': ['New case', 'नया मामला'],
  'Jaanch ka raasta': ['Review steps', 'जाँच के चरण'],
  'Help / FAQ': ['Help / FAQ', 'मदद / सवाल'],
  'Naya case shuru karein': ['Start a new case', 'नया मामला शुरू करें'],
  'Case number aur ATM ID likhein. Baaki cheezein agle screens par aayengi.': ['Enter the case number and ATM ID. The next screens will ask for the rest.', 'मामला नंबर और ATM ID लिखें। बाकी जानकारी अगले चरणों में आएगी।'],
  'Case number': ['Case number', 'मामला नंबर'],
  'Aage badhein': ['Continue', 'आगे बढ़ें'],
  'Chunein →': ['Choose →', 'चुनें →'],
  'Video upload ho raha hai': ['Uploading video', 'वीडियो अपलोड हो रहा है'],
  'Video ka file code milayein': ['Compare video file codes', 'वीडियो के फ़ाइल कोड मिलाएँ'],
  'File code milayein': ['Compare file codes', 'फ़ाइल कोड मिलाएँ'],
  'File format': ['File format', 'फ़ाइल का प्रकार'],
  'Footage color': ['Video color', 'वीडियो का रंग'],
  'Duration': ['Duration', 'अवधि'],
  'File size': ['File size', 'फ़ाइल का आकार'],
  'Review copy': ['Review copy', 'जाँच की कॉपी'],
  'Uploaded video ka file code (SHA-256)': ['Uploaded video file code (SHA-256)', 'अपलोड वीडियो का फ़ाइल कोड (SHA-256)'],
  'Bank se mila file code (SHA-256)': ['File code received from bank (SHA-256)', 'बैंक से मिला फ़ाइल कोड (SHA-256)'],
  'Scan mode': ['Scan mode', 'जाँच का तरीका'],
  'Quick scan': ['Quick scan', 'तेज़ जाँच'],
  'Detailed scan': ['Detailed scan', 'विस्तृत जाँच'],
  'Officer ka note (optional)': ['Officer note (optional)', 'अधिकारी की टिप्पणी (वैकल्पिक)'],
  'Aapne chuna hai': ['Selected', 'आपने चुना है'],
  'Chunne ke liye dabayein': ['Tap to select', 'चुनने के लिए दबाएँ'],
  'Chehra saaf nahi dikh raha': ['Face is not clear', 'चेहरा साफ़ नहीं दिख रहा'],
  'Chehra saaf nahi? Kapde aur scene dekhein': ['Face unclear? Check clothing and scene', 'चेहरा साफ़ नहीं? कपड़े और दृश्य देखें'],
  'Dusri clip scan karein': ['Scan second clip', 'दूसरी रिकॉर्डिंग जाँचें'],
  'Dusri CCTV clip jodein': ['Add another CCTV clip', 'दूसरी CCTV रिकॉर्डिंग जोड़ें'],
  'Nayi clip upload karein': ['Upload a new clip', 'नई रिकॉर्डिंग अपलोड करें'],
  'Ya uploaded clip chunein': ['Or choose an uploaded clip', 'या अपलोड रिकॉर्डिंग चुनें'],
  'Evidence sheet par jaayein →': ['Continue to evidence sheet →', 'साक्ष्य पत्र पर जाएँ →'],
  'Download manifest': ['Download file list', 'फ़ाइल सूची डाउनलोड करें'],
  'MP4, AVI, MOV, MKV ya DVR export. Max 20 GB.': ['MP4, AVI, MOV, MKV, or DVR export. Maximum 20 GB.', 'MP4, AVI, MOV, MKV या DVR रिकॉर्डिंग। अधिकतम 20 GB।'],
  'Wait rok dein': ['Stop waiting', 'इंतज़ार रोकें'],
  'Bank se alag mila code likhein. Upar wala code yahan copy karke verify na karein.': ['Enter the code supplied separately by the bank. Do not copy the uploaded file code above.', 'बैंक से अलग मिला कोड लिखें। ऊपर दिखा कोड यहाँ कॉपी न करें।'],
  'Upload or select footage to continue.': ['Upload or select a video to continue.', 'आगे बढ़ने के लिए वीडियो अपलोड करें या चुनें।'],
  'Enter the actual start shown by the CCTV clock. The end is calculated from the video duration. Use the same clock for the incident.': ['Enter the start time shown by the CCTV clock. We calculate the end time. Use that clock for the transaction too.', 'CCTV घड़ी पर दिखा शुरू होने का समय लिखें। खत्म होने का समय अपने आप निकलेगा। लेन-देन के लिए भी वही घड़ी इस्तेमाल करें।'],
  'Transaction ka time is video ke bahar hai.': ['The transaction time is outside this video.', 'लेन-देन का समय इस वीडियो के बाहर है।'],
  'Quick scan kam frames check karta hai. Chehra kuch pal ke liye dikhe toh Detailed scan chunein.': ['Quick scan checks fewer frames. Choose detailed scan if the face appears only briefly.', 'तेज़ जाँच कम चित्र देखती है। चेहरा थोड़ी देर दिखे तो विस्तृत जाँच चुनें।'],
  'Pichhla scan khatam hote hi yeh scan shuru hoga.': ['This scan starts when the previous scan finishes.', 'पिछली जाँच खत्म होते ही यह शुरू होगी।'],
  'Time badal kar dobara karein': ['Change time and retry', 'समय बदलकर फिर जाँचें'],
  'Saaf chehra nahi mila. “Pakka nahi” chun sakte hain.': ['No clear face found. You can choose “Not sure”.', 'साफ़ चेहरा नहीं मिला। “पक्का नहीं” चुन सकते हैं।'],
  'Select a track': ['Choose a person', 'व्यक्ति चुनें'],
  'Kapdon ka rang sirf color video mein pata chalega.': ['Clothing colors can only be checked in color video.', 'कपड़ों का रंग केवल रंगीन वीडियो में पता चलेगा।'],
  'Appearance cues require a usable person track. Review the source footage if none is available.': ['Appearance details need a visible person. Review the original video if none is available.', 'दिखने की जानकारी के लिए व्यक्ति वीडियो में साफ़ होना चाहिए। नहीं मिले तो मूल वीडियो देखें।'],
  'Verify these automated region estimates against the footage before continuing. Continuing saves them as a review observation.': ['Check these suggested details against the video before continuing.', 'आगे बढ़ने से पहले सुझाई गई जानकारी वीडियो से मिलाएँ।'],
  'Enhanced · review ke liye': ['Enhanced · for review', 'सुधारी गई तस्वीर · जाँच के लिए'],
  'Dusri clips mein dekhein →': ['Search other clips →', 'दूसरी रिकॉर्डिंग में देखें →'],
  'Milta-julta chehra ek lead hai. Identity ka proof nahi.': ['A similar face is a lead, not proof of identity.', 'मिलता-जुलता चेहरा केवल एक सुराग है, पहचान का सबूत नहीं।'],
  'Face search was skipped for this review because no usable face was selected.': ['Face search was skipped because no clear face was selected.', 'साफ़ चेहरा नहीं चुना गया, इसलिए चेहरे की खोज नहीं हुई।'],
  'Search chal rahi hai…': ['Searching…', 'खोज जारी है…'],
  'Possible match': ['Possible match', 'संभावित मेल'],
  'Abhi koi possible match nahi mila.': ['No possible match found yet.', 'अभी कोई संभावित मेल नहीं मिला।'],
  'Camera channel': ['Camera channel', 'कैमरा चैनल'],
  'Clip chunein': ['Choose a clip', 'रिकॉर्डिंग चुनें'],
  'Dusri clip scan ho rahi hai…': ['Scanning the second clip…', 'दूसरी रिकॉर्डिंग जाँची जा रही है…'],
  'Matches phir search karein': ['Search matches again', 'मेल फिर खोजें'],
  'Best face from 4–5 frames': ['Best face from 4–5 frames', '4–5 चित्रों से सबसे साफ़ चेहरा'],
  'Pehli clip mein ek tracked face chunein.': ['Choose a person from the first clip.', 'पहली रिकॉर्डिंग से व्यक्ति चुनें।'],
  'Download se pehle officer ka review check karein.': ['Check the officer review before downloading.', 'डाउनलोड से पहले अधिकारी की जाँच देखें।'],
  'Officer ka choice': ['Officer choice', 'अधिकारी का चुनाव'],
  'Yeh generated sheet local review record hai. Officer ko source video aur facts alag se verify karne honge.': ['This sheet records the local review. The officer must check the original video and facts.', 'यह पत्र स्थानीय जाँच का रिकॉर्ड है। अधिकारी को मूल वीडियो और तथ्य अलग से जाँचने होंगे।'],
  'Officer review poora hone ke baad download milega.': ['Download is available after officer review.', 'अधिकारी की जाँच पूरी होने पर डाउनलोड मिलेगा।'],
  'Review picture PNG download karein': ['Download review picture PNG', 'जाँच की तस्वीर PNG डाउनलोड करें'],
  'Madad chahiye?': ['Need help?', 'मदद चाहिए?'],
  'Har screen par sirf ek kaam karein. Pichhe jaane se saved case nahi mitta.': ['Do one task on each screen. Going back does not erase the saved case.', 'हर स्क्रीन पर एक काम करें। पीछे जाने से सहेजा मामला नहीं मिटता।'],
  'DVR video nahi chal raha?': ['DVR video will not play?', 'DVR वीडियो नहीं चल रहा?'],
  'DVR software mein MP4 (H.264) export karke phir upload karein. Original file apne paas rakhein.': ['Export MP4 (H.264) from the DVR software and upload it. Keep the original file.', 'DVR सॉफ़्टवेयर से MP4 (H.264) निकालकर अपलोड करें। मूल फ़ाइल रखें।'],
  'Bank ka file code match nahi ho raha?': ['Bank file code does not match?', 'बैंक का फ़ाइल कोड नहीं मिल रहा?'],
  'Bank se isi video export ka SHA-256 code maangein. Code alag ho toh file dobara check ya upload karein.': ['Ask the bank for the SHA-256 code of this exact video export. If it differs, check or upload the file again.', 'बैंक से इसी वीडियो का SHA-256 कोड माँगें। अलग हो तो फ़ाइल फिर जाँचें या अपलोड करें।'],
  'Bank aur CCTV time alag hain?': ['Bank and CCTV times differ?', 'बैंक और CCTV के समय अलग हैं?'],
  '“Video ka time milayein” screen par CCTV video ka start time aur transaction ka time dein.': ['Enter the CCTV start time and transaction time on the video time screen.', 'वीडियो के समय वाले चरण में CCTV शुरू होने और लेन-देन का समय लिखें।'],
  'Chehra saaf nahi hai?': ['Face is unclear?', 'चेहरा साफ़ नहीं है?'],
  '“Pakka nahi” chunein. Galat identity confirm karne ki zaroorat nahi hai.': ['Choose “Not sure”. Do not confirm an uncertain identity.', '“पक्का नहीं” चुनें। अनिश्चित पहचान पक्की करने की ज़रूरत नहीं।'],
  'Match ka matlab kya hai?': ['What does a match mean?', 'मेल का मतलब क्या है?'],
  '“Possible match” sirf ek lead hai. Officer ko original videos khud dekhne honge.': ['“Possible match” is only a lead. The officer must check the original videos.', '“संभावित मेल” केवल सुराग है। अधिकारी को मूल वीडियो खुद देखने होंगे।'],
  'Naya case shuru karein? Is screen ka saved progress hat jayega.': ['Start a new case? Saved progress on this screen will be cleared.', 'नया मामला शुरू करें? इस स्क्रीन की सहेजी प्रगति मिट जाएगी।'],
  'वीडियो की जाँच हो रही है…': ['Checking the video…', 'वीडियो की जाँच हो रही है…'],
  'वीडियो फ़ाइल चुनने के लिए यहाँ दबाएँ': ['Choose a video file', 'वीडियो फ़ाइल चुनने के लिए यहाँ दबाएँ'],
  'फ़ाइल भेजी जा रही है।': ['Uploading the file.', 'फ़ाइल भेजी जा रही है।'],
  'फ़ाइल पहुँच गई है। वीडियो का प्रारूप और गुणवत्ता जाँचे जा रहे हैं। बड़ी रिकॉर्डिंग में कुछ मिनट लग सकते हैं।': ['Upload finished. Checking the video format and quality. Large recordings may take a few minutes.', 'फ़ाइल पहुँच गई है। वीडियो का प्रकार और गुणवत्ता जाँचे जा रहे हैं। बड़ी रिकॉर्डिंग में कुछ मिनट लग सकते हैं।'],
  'Code match hua. Bank aur uploaded file ek jaisi hain.': ['Codes match. The bank file and uploaded file are the same.', 'कोड मिले। बैंक और अपलोड की फ़ाइल एक जैसी हैं।'],
  'Code match nahi hua. Bank se isi video export ka code dobara maangein.': ['Codes do not match. Ask the bank for the code of this exact video export.', 'कोड नहीं मिले। बैंक से इसी वीडियो का कोड दोबारा माँगें।'],
  'जाँच शुरू हो रही है…': ['Starting scan…', 'जाँच शुरू हो रही है…'],
  'वीडियो जाँच पूरी हुई': ['Video scan finished', 'वीडियो जाँच पूरी हुई'],
  'वीडियो जाँच पूरी नहीं हुई': ['Video scan failed', 'वीडियो जाँच पूरी नहीं हुई'],
  'वीडियो जाँचा जा रहा है': ['Scanning video', 'वीडियो जाँचा जा रहा है'],
  'जाँच कतार में है': ['Scan is queued', 'जाँच कतार में है'],
  'चित्रों की जाँच हो रही है': ['Checking frames', 'चित्रों की जाँच हो रही है'],
  'त्वरित जाँच': ['Quick scan', 'त्वरित जाँच'],
  'विस्तृत जाँच': ['Detailed scan', 'विस्तृत जाँच'],
  'Detailed scan karein': ['Run detailed scan', 'विस्तृत जाँच करें'],
  'जाँच पूरी हुई। नीचे चेहरे के चित्रों की तुलना करें।': ['Scan finished. Compare the face pictures below.', 'जाँच पूरी हुई। नीचे चेहरे के चित्रों की तुलना करें।'],
  'इस समयावधि में चेहरे का चित्र नहीं मिला। वीडियो का दूसरा समय आज़माएँ।': ['No face found in this time range. Try another time in the video.', 'इस समय में चेहरे का चित्र नहीं मिला। वीडियो का दूसरा समय आज़माएँ।'],
  'क्लिप की जाँच नहीं हो सकी।': ['Could not scan the clip.', 'रिकॉर्डिंग की जाँच नहीं हो सकी।'],
  'पुष्टि नहीं': ['Not confirmed', 'पुष्टि नहीं'],
  'लंबित': ['Pending', 'लंबित'],
  'अनुपलब्ध': ['Unavailable', 'अनुपलब्ध'],
  'Video chunein': ['Choose a video', 'वीडियो चुनें'],
  'ATM ka video ya DVR export upload karein. Original file local machine par rakhi jayegi.': ['Upload the ATM video or DVR export. Keep the original file on this machine.', 'ATM वीडियो या DVR रिकॉर्डिंग अपलोड करें। मूल फ़ाइल इस मशीन पर सुरक्षित रहेगी।'],
  'Pehle se available': ['Already uploaded', 'पहले से अपलोड'],
  'Video ki file check karein': ['Check the video file', 'वीडियो फ़ाइल जाँचें'],
  'Video ka time milayein': ['Set the video time', 'वीडियो का समय मिलाएँ'],
  'CCTV video kab shuru hua?': ['When did the CCTV video start?', 'CCTV वीडियो कब शुरू हुआ?'],
  'CCTV video kab khatam hua?': ['When did the CCTV video end?', 'CCTV वीडियो कब खत्म हुआ?'],
  'Transaction kab hua?': ['When was the transaction?', 'लेन-देन कब हुआ?'],
  'Kitna time check karein?': ['How much time should we check?', 'कितना समय जाँचें?'],
  'Video scan karein →': ['Scan video →', 'वीडियो जाँचें →'],
  'Person dekhein →': ['Review people →', 'लोगों को देखें →'],
  'Transaction wala person kaun ho sakta hai?': ['Who may have made the transaction?', 'लेन-देन किस व्यक्ति ने किया हो सकता है?'],
  'Face aur poora scene dekhkar khud faisla karein. Sirf photo se identity confirm nahi hoti.': ['Check the face and full scene before deciding. A photo alone cannot confirm identity.', 'फैसला करने से पहले चेहरा और पूरा दृश्य देखें। सिर्फ तस्वीर से पहचान पक्की नहीं होती।'],
  'Poora scene dekhein ↗': ['View full scene ↗', 'पूरा दृश्य देखें ↗'],
  'Pakka nahi': ['Not sure', 'पक्का नहीं'],
  'Is person ko chunein →': ['Choose this person →', 'इस व्यक्ति को चुनें →'],
  'Best frames dekhein': ['Review best frames', 'सबसे अच्छे चित्र देखें'],
  'Dusri clips mein dekhein': ['Search other clips', 'दूसरी रिकॉर्डिंग में देखें'],
  'Evidence sheet': ['Evidence sheet', 'साक्ष्य पत्र'],
  'Evidence sheet download karein ↓': ['Download evidence sheet ↓', 'साक्ष्य पत्र डाउनलोड करें ↓'],
  '← Pichhe jaayein': ['← Go back', '← पीछे जाएँ'],
};
type Draft = { step: number; caseNumber: string; atmId: string; clipId: string; analysisId: string; selectedId: string; uncertain: boolean; reviewed: boolean; timeMode: 'clip' | 'absolute'; transactionTime: string; clipStart: string; windowSeconds: number; quickScan: boolean; note: string; appearanceTrack?: string; faceUnavailable?: boolean; extraClipId?: string; extraAnalysisId?: string };
const fresh: Draft = { step: 1, caseNumber: '', atmId: '', clipId: '', analysisId: '', selectedId: '', uncertain: false, reviewed: false, timeMode: 'clip', transactionTime: '', clipStart: '', windowSeconds: 30, quickScan: true, note: '' };
// Treat inputs as readings on the same CCTV clock, independent of this device's timezone.
function clockMs(value: string) {
  return value ? Date.parse(`${value}Z`) : Number.NaN;
}

function clockText(value: number) {
  return Number.isFinite(value) ? new Date(value).toISOString().slice(0, 19).replace('T', ' ') : '';
}

function savedDraft(): Draft { try { return { ...fresh, ...JSON.parse(localStorage.getItem('drishti-tool-draft') || '{}') }; } catch { return fresh; } }
function message(error: unknown) { return error instanceof Error && error.name === 'AbortError' ? 'अपलोड रोक दिया गया। सर्वर पर फ़ाइल की जाँच कुछ समय तक चल सकती है।' : error instanceof Error ? error.message : 'कुछ गड़बड़ हुई। फिर से प्रयास करें।'; }

export default function GuidedWorkflow({ user }: { user: AuthUser }) {
  const { language } = useLocale();
  const guideText = (value: string) => language === 'hinglish' ? value : guideLabels[value]?.[language === 'hi' ? 1 : 0] ?? value;
  const stepNames = language === 'en'
    ? ['Access', 'New case', 'Upload video', 'File check', 'Transaction', 'Scan', 'Choose person', 'Best frames', 'Other clips', 'Evidence sheet']
    : language === 'hi' ? steps : ['Access', 'Naya case', 'Video upload', 'File check', 'Transaction', 'Scan', 'Person chunein', 'Best frames', 'Dusri clips', 'Evidence sheet'];
  const [draft, setDraft] = useState<Draft>(savedDraft);
  const [clips, setClips] = useState<Clip[]>([]);
  const [extraAnalysis, setExtraAnalysis] = useState<Analysis | null>(null);
  const [extraTime, setExtraTime] = useState('');
  const [extraCamera, setExtraCamera] = useState('ATM-02');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [reviewPicture, setReviewPicture] = useState<{ analysisId: string; trackId: number; result: FaceEnhancement } | null>(null);
  const [matches, setMatches] = useState<(Candidate & { similarity: number; filename: string })[]>([]);
  const [inspectedCandidate, setInspectedCandidate] = useState<Candidate | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bankDigest, setBankDigest] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadSeconds, setUploadSeconds] = useState(0);
  const uploadController = useRef<AbortController | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const clip = clips.find((item) => item.id === draft.clipId);
  const bankCheck = clip?.forensics?.bankFingerprint;
  const bankVerified = bankCheck?.status === 'match' && bankDigest.trim().toLowerCase() === bankCheck.bankSha256;
  const go = (step: number) => {
    if (step > 3 && !bankVerified) {
      setError('Bank ka diya hua file hash match hona zaroori hai. Pehle File check karein.');
      update({ step: 3 });
      return;
    }
    setError('');
    update({ step: Math.max(1, Math.min(9, step)) });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const startMs = clockMs(draft.clipStart);
  const endMs = startMs + (clip?.duration ?? 0) * 1000;
  const incidentMs = clockMs(draft.transactionTime);
  const incidentInside = Number.isFinite(incidentMs) && incidentMs >= startMs && incidentMs < endMs;
  const candidates = analysis?.candidates || [];
  const selected = candidates.find((item) => item.id === draft.selectedId);
  const trackFrames = selected && selected.trackId > 0 ? candidates.filter(
    (item) => item.trackId === selected.trackId && item.reviewStatus !== 'rejected',
  ) : [];

  const trackAppearance = analysis?.result.trackAppearance ?? {};
  const faceCandidates = trackFrames.length ? trackFrames : selected ? [selected] : [];
  const usableFace = faceCandidates.some((candidate) => candidate.score > 0 && !candidate.flags.some((flag) =>
    ['low resolution', 'low face confidence', 'partial face', 'possible mask', 'possible helmet', 'possible cap / headgear'].includes(flag),
  ));
  const showAppearance = draft.uncertain || (draft.faceUnavailable ?? !usableFace);
  const selectedTrack = selected?.trackId ? String(selected.trackId) : '';
  const appearanceTrack = selectedTrack || draft.appearanceTrack || '';
  const appearance = trackAppearance[appearanceTrack] ?? [];
  const appearanceSample = [...appearance].sort((a, b) => Object.keys(b.colors).length - Object.keys(a.colors).length)[0];
  const ratios = appearance.map((sample) => sample.boxRatio).sort((a, b) => a - b);
  const silhouetteRatio = ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
  useEffect(() => { setBankDigest(''); }, [clip?.id]);
  useEffect(() => {
    if (user && clip && draft.step > 3 && bankCheck?.status !== 'match') update({ step: 3 });
  }, [user, clip?.id, bankCheck?.status, draft.step]);
  const verifyBankDigest = () => void run(async () => {
    if (!clip) return;
    const forensics = await api.verifyBankFingerprint(clip.id, bankDigest.trim());
    setClips((items) => items.map((item) => item.id === clip.id ? { ...item, forensics } : item));
  });
  const chooseClip = (id: string) => {
    setBankDigest('');
    setAnalysis(null);
    update({ clipId: id, analysisId: '', selectedId: '', appearanceTrack: '', faceUnavailable: false, reviewed: false,
      uncertain: false, clipStart: '', transactionTime: '', timeMode: 'absolute', extraClipId: '', extraAnalysisId: '' });
    go(3);
  };

  useEffect(() => { localStorage.setItem('drishti-tool-draft', JSON.stringify(draft)); }, [draft]);
  useEffect(() => {
    if (!uploading) return;
    const started = Date.now();
    const timer = window.setInterval(() => setUploadSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [uploading]);
  useEffect(() => { if (user) api.clips().then((items) => { setClips(items); setDraft((current) => {
    const validClip = !current.clipId || items.some((item) => item.id === current.clipId);
    if (validClip) return current;
    setAnalysis(null); setError('सहेजे गए मामले का वीडियो नहीं मिला। कृपया वीडियो फिर से चुनें।');
    return { ...current, clipId: '', analysisId: '', selectedId: '', extraClipId: '', extraAnalysisId: '', reviewed: false, step: Math.min(current.step, 2) };
  }); }).catch((err) => setError(message(err))); }, [user]);
  useEffect(() => {
    if (!user || !draft.analysisId) return;
    const id = draft.analysisId;
    let active = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await api.analysis(id);
        if (!active) return;
        setAnalysis(result);
        if (result.status === 'queued' || result.status === 'running') {
          timer = window.setTimeout(() => void poll(), 1500);
        }
      } catch (err) {
        if (active) {
          const missing = err instanceof Error && /analysis not found/i.test(err.message);
          if (missing) {
            setAnalysis(null);
            update({ analysisId: '', selectedId: '', reviewed: false, step: Math.min(draft.step, 4) });
            setError(draft.step >= 5 ? 'पुरानी जाँच नहीं मिली। लेन-देन का समय बताकर नई जाँच शुरू करें।' : '');
          } else {
            setError('जाँच की जानकारी अभी नहीं मिल सकी। स्थानीय सर्वर से संपर्क फिर से किया जा रहा है।');
            timer = window.setTimeout(() => void poll(), 3000);
          }
        }
      }
    };
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [user, draft.analysisId]);

  useEffect(() => {
    if (!user || draft.step !== 8 || !draft.extraAnalysisId) return;
    const id = draft.extraAnalysisId;
    let active = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await api.analysis(id);
        if (!active) return;
        setExtraAnalysis(result);
        if (result.status === 'queued' || result.status === 'running') {
          timer = window.setTimeout(() => void poll(), 1500);
        }
      } catch (err) {
        if (active) {
          setError(message(err));
          setDraft((current) => current.extraAnalysisId === id ? { ...current, extraAnalysisId: '' } : current);
        }
      }
    };
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [user, draft.step, draft.extraAnalysisId]);

  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work(); } catch (err) { setError(message(err)); } finally { setBusy(false); } };
  const upload = (file: File | undefined, additional = false) => {
    if (!file) return;
    if (file.size > MAX_CLIP_BYTES) { setError('Video 20 GB se bada hai. Chhota clip upload karein.'); return; }
    const controller = new AbortController();
    uploadController.current = controller;
    setUploading(true);
    setUploadPercent(0);
    setUploadSeconds(0);
    void run(async () => {
      const result = await api.upload(file, additional ? extraCamera : 'ATM-01', '', setUploadPercent, controller.signal);
      setClips((items) => [result, ...items]);
      if (additional) {
        setExtraTime('');
        setExtraAnalysis(null);
        update({ extraClipId: result.id, extraAnalysisId: '' });
      } else {
        chooseClip(result.id);
      }
    }).finally(() => { setUploading(false); uploadController.current = null; });
  };
  const scan = () => void run(async () => {
    if (!clip) throw new Error('Pehle video chunein.');
    if (!bankVerified) throw new Error('Pehle bank ka file hash match karein.');
    if (!incidentInside) throw new Error('Transaction ka time is video ke andar hona chahiye.');
    const result = await api.analyze({ clip_id: clip.id, transaction_time: draft.transactionTime, time_mode: 'absolute', clip_start_time: draft.clipStart, transaction_ref: '', case_ref: draft.caseNumber, window_seconds: draft.windowSeconds, quick_scan: draft.quickScan });
    update({ analysisId: result.id, selectedId: '', uncertain: false, reviewed: false, faceUnavailable: false, appearanceTrack: '', step: 5 }); setAnalysis(null);
  });
  const extraClip = clips.find((item) => item.id === draft.extraClipId && item.id !== draft.clipId);
  const activeExtraAnalysis = extraAnalysis?.id === draft.extraAnalysisId ? extraAnalysis : null;
  const scanningExtra = Boolean(draft.extraAnalysisId && (!activeExtraAnalysis || activeExtraAnalysis.status === 'queued' || activeExtraAnalysis.status === 'running'));
  const scanExtra = (event: React.FormEvent) => {
    event.preventDefault();
    if (!extraClip || busy || scanningExtra) return;
    void run(async () => {
      const result = await api.analyze({
        clip_id: extraClip.id, transaction_time: extraTime, time_mode: 'clip',
        clip_start_time: '', transaction_ref: '', case_ref: draft.caseNumber, window_seconds: draft.windowSeconds, quick_scan: draft.quickScan,
      });
      update({ extraAnalysisId: result.id });
      setExtraAnalysis(null);
    });
  };

  const confirm = (candidate?: Candidate) => void run(async () => {
    if (candidate) { await api.review(candidate.id, 'selected', draft.note); update({ selectedId: candidate.id, uncertain: false, reviewed: true }); }
    else { if (analysis) await api.recordFootageObservation(analysis.id, { time: analysis.transactionOffsetSeconds || 0, visibility: 'unavailable', note: draft.note || 'Officer could not confirm a transaction person.', incidentId: '' }); update({ selectedId: '', uncertain: true, reviewed: true }); }
    update({ faceUnavailable: undefined, appearanceTrack: '' });
    go(7);
  });
  const search = () => void run(async () => {
    if (showAppearance && analysis && appearanceSample && silhouetteRatio !== null) {
      const colors = Object.entries(appearanceSample.colors).map(([region, color]) => `${region}: ${color}`);
      const note = `Appearance cues (Track ${appearanceTrack}, clip time ${formatDuration(appearanceSample.time)}): ${[...colors, `median person-box width/height ${silhouetteRatio.toFixed(2)}`].join(', ')}. Automated cues for officer review.`;
      if (!analysis.observations?.some((item) => item.note === note)) {
        await api.recordFootageObservation(analysis.id, { time: appearanceSample.time, visibility: 'unavailable', note });
      }
    }
    if (!showAppearance && draft.selectedId) {
      const result = await api.search(draft.selectedId);
      setMatches(result.matches);
    } else setMatches([]);
    go(8);
  });
  const scanMode = analysis?.result.scanMode ?? (draft.quickScan ? 'quick' : 'detailed');

  return <div className="guided-flow"><div className="app-body"><nav className="step-nav" aria-label="Case steps"><p>{guideText("Jaanch ka raasta")}</p>{stepNames.slice(1).map((name, index) => <button key={name} disabled={index + 1 > draft.step || index + 1 > 3 && !bankVerified || index + 1 === 5 && !draft.analysisId} className={draft.step === index + 1 ? 'active' : ''} onClick={() => go(index + 1)}><span>{index + 1}</span>{name}</button>)}</nav><main className="work"><div className="work-top"><span>{language === 'hi' ? 'चरण' : language === 'en' ? 'STEP' : 'STEP'} {draft.step} / 9</span><button type="button" onClick={() => setHelpOpen(true)}>{guideText("Help / FAQ")}</button><button onClick={() => { if (window.confirm(guideText('Naya case shuru karein? Is screen ka saved progress hat jayega.'))) { setDraft(fresh); setAnalysis(null); setMatches([]); } }}>{guideText("Naya case")}</button></div>{error && <div role="alert" className="error">{error}</div>}
    {draft.step === 1 && <section className="task"><h1>{guideText("Naya case shuru karein")}</h1><p>{guideText("Case number aur ATM ID likhein. Baaki cheezein agle screens par aayengi.")}</p><div className="fields"><label>{guideText("Case number")}<input value={draft.caseNumber} onChange={(e) => update({ caseNumber: e.target.value })} placeholder="Jaise FIR-2026-014" maxLength={40} /></label><label>ATM ID<input value={draft.atmId} onChange={(e) => update({ atmId: e.target.value })} placeholder="Jaise ATM-014" maxLength={40} /></label></div><button className="primary" disabled={!draft.caseNumber.trim() || !draft.atmId.trim()} onClick={() => go(2)}>{guideText("Aage badhein")} <span>→</span></button></section>}
    {draft.step === 2 && <section className="task">
      <h1>{guideText("Video chunein")}</h1>
      <p>{guideText("ATM ka video ya DVR export upload karein. Original file local machine par rakhi jayegi.")}</p>
      <label className="upload-zone">
        <span className="upload-symbol">↑</span>
        <strong>{uploading ? uploadPercent < 100 ? `${guideText('Video upload ho raha hai')}: ${uploadPercent}%` : guideText('वीडियो की जाँच हो रही है…') : guideText('वीडियो फ़ाइल चुनने के लिए यहाँ दबाएँ')}</strong>
        <small>{guideText("MP4, AVI, MOV, MKV ya DVR export. Max 20 GB.")}</small>
        <input type="file" accept="video/*,.dav,.h264,.264,.asf,.ts,.m4v,.vob" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.currentTarget.value = ''; }} />
      </label>
      {uploading && <div className="upload-progress" role="status">
        <progress max={100} value={uploadPercent} aria-label="Video upload progress" />
        <p>{uploadPercent < 100 ? guideText('फ़ाइल भेजी जा रही है।') : guideText('फ़ाइल पहुँच गई है। वीडियो का प्रारूप और गुणवत्ता जाँचे जा रहे हैं। बड़ी रिकॉर्डिंग में कुछ मिनट लग सकते हैं।')}</p>
        <small>{Math.floor(uploadSeconds / 60)} min {uploadSeconds % 60} sec hue</small>
        <button type="button" className="secondary" onClick={() => uploadController.current?.abort()}>{guideText("Wait rok dein")}</button>
      </div>}
      {clips.length > 0 && <div className="compact-list"><h2>{guideText("Pehle se available")}</h2>{clips.slice(0, 5).map((item) => <button key={item.id} onClick={() => chooseClip(item.id)}>{item.filename}<span>{guideText("Chunein →")}</span></button>)}</div>}
      <Back onClick={() => go(1)} />
    </section>}
    {draft.step === 3 && <section className="task">
      <h1>{guideText("Video ki file check karein")}</h1>
      {clip ? <>
        <div className="file-preview"><video src={clip.videoUrl} poster={clip.posterUrl} controls preload="metadata" />
          <div><strong>{clip.filename}</strong><dl>
            <dt>{guideText("File format")}</dt><dd>{clip.filename.split('.').pop()?.toUpperCase() || 'Unknown'}</dd>
            <dt>Codec</dt><dd>{clip.codec || 'Unknown'}</dd>
            <dt>{guideText("Footage color")}</dt><dd>{clip.forensics?.colorMode || 'Unknown'}</dd>
            <dt>{guideText("Duration")}</dt><dd>{formatDuration(clip.duration)}</dd>
            <dt>{guideText("File size")}</dt><dd>{formatBytes(clip.sizeBytes)}</dd>
            <dt>{guideText("Review copy")}</dt><dd>{clip.normalized ? clip.playbackCodec : 'Original upload'}</dd>
          </dl></div>
        </div>
        <div className="fields"><label>{guideText("Uploaded video ka file code (SHA-256)")}<code className="hash-value">{clip.sha256}</code></label>
          <label>{guideText("Bank se mila file code (SHA-256)")}<input value={bankDigest} onChange={(event) => setBankDigest(event.target.value)}
            placeholder="Bank ka 64-character code" spellCheck={false} /><small>{guideText("Bank se alag mila code likhein. Upar wala code yahan copy karke verify na karein.")}</small></label>
        </div>
        <button type="button" className="secondary" disabled={busy || !/^[0-9a-f]{64}$/i.test(bankDigest.trim())} onClick={verifyBankDigest}>{guideText("File code milayein")}</button>
        {bankCheck && bankDigest.trim().toLowerCase() === bankCheck.bankSha256 && <div className={bankCheck.status === 'match' ? 'notice' : 'error'} role="status">
          {guideText(bankCheck.status === 'match' ? 'Code match hua. Bank aur uploaded file ek jaisi hain.'
            : 'Code match nahi hua. Bank se isi video export ka code dobara maangein.')} {bankCheck.checkedAt}.
        </div>}
        <button className="primary" disabled={busy || !clip.previewReady || !bankVerified} onClick={() => go(4)}>{guideText("Video ka time milayein")}</button>
      </> : <p>{guideText("Upload or select footage to continue.")}</p>}
      <Back onClick={() => go(2)} />
    </section>}
    {draft.step === 4 && <section className="task"><h1>{guideText("Video ka time milayein")}</h1>
      <p>{guideText("Enter the actual start shown by the CCTV clock. The end is calculated from the video duration. Use the same clock for the incident.")}</p>
      <div className="fields">
        <label>{guideText("CCTV video kab shuru hua?")}<input type="datetime-local" step="1" value={draft.clipStart} onChange={(e) => update({ clipStart: e.target.value })} /></label>
        <label>{guideText("CCTV video kab khatam hua?")}<input readOnly value={clockText(endMs)} placeholder="Calculated from start time and clip duration" /></label>
        <label>{guideText("Transaction kab hua?")}<input type="datetime-local" step="1" value={draft.transactionTime} onChange={(e) => update({ transactionTime: e.target.value })} /></label>
        <label>{guideText("Kitna time check karein?")}<select value={draft.windowSeconds} onChange={(e) => update({ windowSeconds: Number(e.target.value) })}>
          <option value={15}>±15 seconds</option><option value={30}>±30 seconds</option><option value={60}>±1 minute</option>
          <option value={120}>±2 minutes</option><option value={300}>±5 minutes</option>
        </select></label>
        {incidentInside && <p>Scan from {clockText(Math.max(startMs, incidentMs - draft.windowSeconds * 1000))} to {clockText(Math.min(endMs, incidentMs + draft.windowSeconds * 1000))}.</p>}
        {Number.isFinite(incidentMs) && Number.isFinite(startMs) && !incidentInside && <p role="alert">{guideText("Transaction ka time is video ke bahar hai.")}</p>}
      <label>{guideText("Scan mode")}<select value={draft.quickScan ? 'quick' : 'detailed'} onChange={(event) => update({ quickScan: event.target.value === 'quick' })}>
        <option value="quick">{guideText("Quick scan")}</option><option value="detailed">{guideText("Detailed scan")}</option>
      </select><small>{guideText("Quick scan kam frames check karta hai. Chehra kuch pal ke liye dikhe toh Detailed scan chunein.")}</small></label>
    </div><button className="primary" disabled={busy || !incidentInside || !bankVerified} onClick={scan}>{guideText(busy ? 'जाँच शुरू हो रही है…' : 'Video scan karein →')}</button><Back onClick={() => go(3)} /></section>}
    {draft.step === 5 && <section className="task">
      <h1>{guideText(analysis?.status === 'completed' ? 'वीडियो जाँच पूरी हुई' : analysis?.status === 'failed' ? 'वीडियो जाँच पूरी नहीं हुई' : 'वीडियो जाँचा जा रहा है')}</h1>
      <p>{guideText(scanMode === 'quick' ? 'त्वरित जाँच' : 'विस्तृत जाँच')} · {draft.transactionTime} ±{draft.windowSeconds} sec.</p>
      <div className="scan-box" role="status">
        {analysis?.status === 'completed' ? <strong>{analysis.result.peopleSeen || 0} person tracks · {analysis.candidates.length} face frames</strong>
          : analysis?.status === 'failed' ? <strong>{analysis.error}</strong>
          : <>
            <strong>{guideText(analysis?.status === 'queued' ? 'जाँच कतार में है' : 'चित्रों की जाँच हो रही है')}</strong>
            {analysis?.status === 'running' && <><progress aria-label="Scan progress" max={100} value={analysis.result.progressPercent ?? 0} />
              <span>{analysis.result.progressPercent ?? 0}% · {analysis.result.sampledFrames ?? 0} frames checked</span></>}
            {analysis?.status === 'queued' && <span>{guideText("Pichhla scan khatam hote hi yeh scan shuru hoga.")}</span>}
          </>}
      </div>
      {analysis?.status === 'completed' && <button className="primary" onClick={() => go(6)}>{guideText("Person dekhein →")}</button>}
      {analysis?.status === 'failed' && <button className="secondary" onClick={() => go(4)}>{guideText("Time badal kar dobara karein")}</button>}
      {analysis?.status === 'completed' && analysis.result.scanMode === 'quick' &&
        <button className="back" onClick={() => { update({ quickScan: false }); go(4); }}>{guideText('Detailed scan karein')}</button>}
      <Back onClick={() => go(4)} />
    </section>}
    {draft.step === 6 && <section className="task">
      <h1>{guideText("Transaction wala person kaun ho sakta hai?")}</h1>
      <p>{guideText("Face aur poora scene dekhkar khud faisla karein. Sirf photo se identity confirm nahi hoti.")}</p>
      {analysis?.result.primaryTerminalTrack != null && <div className="notice">{language === 'en' ? `The system suggests person ${analysis.result.primaryTerminalTrack} near the ATM. Check the video yourself.` : language === 'hi' ? `सिस्टम को ATM के पास व्यक्ति ${analysis.result.primaryTerminalTrack} दिखा। यह केवल सुझाव है।` : `System ko ATM ke paas Person ${analysis.result.primaryTerminalTrack} relevant laga. Yeh sirf suggestion hai.`}</div>}
      {candidates.length ? <div className="person-review-list">{candidates.slice(0, 6).map((item) => <article className={draft.selectedId === item.id ? 'person-review-row chosen' : 'person-review-row'} key={item.id}>
        <button type="button" className="person-review-choice" aria-pressed={draft.selectedId === item.id} onClick={() => update({ selectedId: item.id, uncertain: false })}>
          <img src={item.imageUrl} alt={`Person ${item.trackId} ka face crop`} />
          <span className="person-review-copy"><strong>{language === 'hi' ? 'व्यक्ति' : 'Person'} {item.trackId}</strong><small>{language === 'hi' ? 'वीडियो समय' : 'Video time'} {item.timeLabel}</small><small>{language === 'hi' ? 'चित्र गुणवत्ता' : 'Frame quality'} {Math.round(item.score)}/100</small><em>{guideText(draft.selectedId === item.id ? 'Aapne chuna hai' : 'Chunne ke liye dabayein')}</em></span>
        </button>
        <button type="button" className="person-review-open" onClick={() => setInspectedCandidate(item)}>{guideText("Poora scene dekhein ↗")}</button>
      </article>)}</div> : <div className="notice">{guideText("Saaf chehra nahi mila. “Pakka nahi” chun sakte hain.")}</div>}
      <label className="person-review-note">{guideText("Officer ka note (optional)")}<textarea value={draft.note} onChange={(e) => update({ note: e.target.value })} placeholder="Aapne kya dekha?" maxLength={500} /></label>
      <div className="actions person-review-actions"><button className="secondary" disabled={busy} onClick={() => confirm()}>{guideText("Pakka nahi")}</button><button className="primary" disabled={busy || !selected} onClick={() => confirm(selected)}>{guideText("Is person ko chunein →")}</button></div>
      <Back onClick={() => go(5)} />
    </section>}
    {draft.step === 7 && <section className="task"><h1>{guideText(showAppearance ? 'Chehra saaf nahi? Kapde aur scene dekhein' : 'Best frames dekhein')}</h1>
      {selected && !draft.uncertain && <label><input type="checkbox" checked={showAppearance}
      onChange={(event) => update({ faceUnavailable: event.target.checked })} /> {guideText('Chehra saaf nahi dikh raha')}</label>}
    {showAppearance && <>
      {!selected?.trackId && Object.keys(trackAppearance).length > 0 && <label>Video mein person chunein
        <select value={appearanceTrack} onChange={(event) => update({ appearanceTrack: event.target.value })}>
          <option value="">{guideText("Select a track")}</option>
          {Object.keys(trackAppearance).map((id) => <option key={id} value={id}>Track {id} at {formatDuration(trackAppearance[id][0].time)}</option>)}
        </select>
      </label>}
      {appearanceSample && clip && <div className="file-preview"><video key={appearanceSample.time} src={`${clip.videoUrl}#t=${appearanceSample.time}`} controls preload="metadata" /></div>}
      {clip?.forensics?.colorMode === 'color' && appearanceSample && <dl>
        {['Upper clothing', 'Trousers', 'Footwear area', 'Cap', 'Eyewear'].map((region) =>
          <div key={region}><dt>{region}</dt><dd>{appearanceSample.colors[region] || 'Unavailable'}</dd></div>)}
      </dl>}
      {clip?.forensics?.colorMode !== 'color' && <p>{guideText("Kapdon ka rang sirf color video mein pata chalega.")}</p>}
      {silhouetteRatio !== null && <p>Median person-box width ÷ height: {silhouetteRatio.toFixed(2)} across {appearance.length} samples. Posture and camera angle affect this estimate.</p>}
      {!appearanceSample && <p>{guideText("Appearance cues require a usable person track. Review the source footage if none is available.")}</p>}
      {appearanceSample && <p>{guideText("Verify these automated region estimates against the footage before continuing. Continuing saves them as a review observation.")}</p>}
    </>}
    {selected && !showAppearance && <div className="face-grid">
      <figure className="face"><img src={selected.imageUrl} alt="Original selected face crop" /><figcaption>Original · {selected.timeLabel}</figcaption></figure>
      <figure className="face"><img src={selected.enhancedUrl} alt="Enhanced face crop for review" /><figcaption>{guideText("Enhanced · review ke liye")}</figcaption></figure>
    </div>}
    {analysis && !showAppearance && trackFrames.length > 0 && <div className="guided-extra-clip guided-track-picture">
      <TrackFacePicture key={trackFrames.map((frame) => frame.id).join(',')} analysis={analysis} frames={trackFrames}
        onResult={(result) => setReviewPicture({ analysisId: analysis.id, trackId: trackFrames[0].trackId, result })} />
    </div>}
    {!showAppearance && <p>Quality score aur dikkat ek saath dekhein. Officer ka choice: {draft.uncertain ? 'पुष्टि नहीं' : `Person ${selected?.trackId || ''}`}.</p>}{!showAppearance && candidates.length > 0 && <div className="frame-list">{candidates.slice(0, 8).map((item) => <div className="frame-row" key={item.id}><img src={item.imageUrl} alt={`Face frame at ${item.timeLabel}`} /><div><strong>{item.timeLabel}</strong><span>Quality {Math.round(item.score)}/100</span><small>{item.flags.length ? item.flags.join(', ') : 'गुणवत्ता संबंधी चेतावनी नहीं'}</small></div></div>)}</div>}<button className="primary" disabled={busy} onClick={search}>{guideText("Dusri clips mein dekhein →")}</button><Back onClick={() => go(6)} /></section>}
    {draft.step === 8 && <section className="task"><h1>{guideText("Dusri clips mein dekhein")}</h1><p>{guideText("Milta-julta chehra ek lead hai. Identity ka proof nahi.")}</p>{showAppearance ? <div className="notice">{guideText("Face search was skipped for this review because no usable face was selected.")}</div> : busy ? <p>{guideText("Search chal rahi hai…")}</p> : matches.length ? <div className="frame-list">{matches.slice(0, 8).map((item) => <div className="frame-row" key={item.id}><img src={item.imageUrl} alt="Possible match frame" /><div><strong>{guideText("Possible match")}</strong><span>{item.filename}</span><small>{Math.round(item.similarity)}% milta-julta · {item.timeLabel}</small></div></div>)}</div> : <div className="notice">{guideText("Abhi koi possible match nahi mila.")}</div>}<div className="guided-extra-clip">
      <h2>{guideText("Dusri CCTV clip jodein")}</h2>
      <label>{guideText("Camera channel")}<select value={extraCamera} onChange={(event) => setExtraCamera(event.target.value)} disabled={busy}>
        {['ATM-01', 'ATM-02', 'ATM-03', 'ATM-04'].map((channel) => <option key={channel}>{channel}</option>)}
      </select></label>
      <label>{guideText("Nayi clip upload karein")}<input type="file" accept="video/*,.dav,.h264,.264,.asf,.ts,.m4v,.vob" disabled={busy}
        onChange={(event) => { upload(event.target.files?.[0], true); event.target.value = ''; }} /></label>
      {uploading && <div role="status">
        <p>{uploadPercent < 100 ? `Upload ${uploadPercent}%` : 'वीडियो की जाँच हो रही है…'}</p>
        <button type="button" className="secondary" onClick={() => uploadController.current?.abort()}>{guideText("Wait rok dein")}</button>
      </div>}
      <label>{guideText("Ya uploaded clip chunein")}<select value={extraClip?.id || ''} disabled={busy}
        onChange={(event) => { update({ extraClipId: event.target.value, extraAnalysisId: '' }); setExtraTime(''); setExtraAnalysis(null); }}>
        <option value="">{guideText("Clip chunein")}</option>
        {clips.filter((item) => item.id !== draft.clipId).map((item) => <option key={item.id} value={item.id}>{item.filename}</option>)}
      </select></label>
      {extraClip && <form onSubmit={scanExtra}>
        <label>Dusri clip mein person ka video time (HH:MM:SS)
          <input required placeholder="00:02:15" pattern="[0-9]{2}:[0-5][0-9]:[0-5][0-9]" value={extraTime} onChange={(event) => setExtraTime(event.target.value)} />
        </label>
        <button className="secondary" type="submit" disabled={busy || scanningExtra}>{guideText("Dusri clip scan karein")}</button>
      </form>}
      {scanningExtra && !error && <p role="status">{guideText("Dusri clip scan ho rahi hai…")}</p>}
      {activeExtraAnalysis?.status === 'failed' && <p role="alert">{activeExtraAnalysis.error || guideText('क्लिप की जाँच नहीं हो सकी।')}</p>}
      {activeExtraAnalysis?.status === 'completed' && <p role="status">
        {guideText(activeExtraAnalysis.candidates.some((crop) => crop.trackId > 0) ? 'जाँच पूरी हुई। नीचे चेहरे के चित्रों की तुलना करें।' : 'इस समयावधि में चेहरे का चित्र नहीं मिला। वीडियो का दूसरा समय आज़माएँ।')}
      </p>}
      {selected && <button className="secondary" type="button" disabled={busy} onClick={() => void run(async () => {
        const result = await api.search(selected.id);
        setMatches(result.matches);
      })}>{guideText("Matches phir search karein")}</button>}
    </div>
    <div className="guided-extra-clip">
      {analysis && !showAppearance && selected && selected.trackId > 0
        ? <CrossCameraFaceReview key={selected.id + ':' + (draft.extraAnalysisId || '') + ':' + (activeExtraAnalysis?.status || '')}
          analyses={[{ ...analysis, candidates: candidates.filter((crop) => crop.trackId === selected.trackId) }, ...(activeExtraAnalysis ? [activeExtraAnalysis] : [])]}
          initialCandidateId={selected.id} />
        : <><h2>{guideText("Best face from 4–5 frames")}</h2><p>{guideText("Pehli clip mein ek tracked face chunein.")}</p></>}
    </div>
    <button className="primary" onClick={() => go(9)}>{guideText("Evidence sheet par jaayein →")}</button><Back onClick={() => go(7)} /></section>}
    {draft.step === 9 && <section className="task"><h1>{guideText("Evidence sheet")}</h1><p>{guideText("Download se pehle officer ka review check karein.")}</p><div className="summary"><div><span>Case</span><strong>{draft.caseNumber}</strong></div><div><span>ATM ID</span><strong>{draft.atmId}</strong></div><div><span>Video</span><strong>{clip?.filename || guideText('अनुपलब्ध')}</strong></div><div><span>{guideText("Officer ka choice")}</span><strong>{draft.uncertain ? guideText('पुष्टि नहीं') : selected ? `Person ${selected.trackId}` : guideText('लंबित')}</strong></div></div><div className="notice">{guideText("Yeh generated sheet local review record hai. Officer ko source video aur facts alag se verify karne honge.")}</div>{draft.reviewed && analysis?.status === 'completed' && <a className="secondary" href={`/api/evidence/${analysis.id}/manifest.json`} download>{guideText("Download manifest")}</a>}{draft.reviewed && analysis?.status === 'completed' ? <a className="primary download" href={`/api/evidence/${analysis.id}.pdf`} download>{guideText("Evidence sheet download karein ↓")}</a> : <p className="error">{guideText("Officer review poora hone ke baad download milega.")}</p>}{reviewPicture && !showAppearance && reviewPicture.analysisId === analysis?.id && reviewPicture.trackId === selected?.trackId &&
      <div><a className="secondary" href={reviewPicture.result.imageUrl} download="drishti-final-face.png">{guideText("Review picture PNG download karein")}</a></div>}
      <Back onClick={() => go(8)} /></section>}
  </main></div>{inspectedCandidate && <FrameInspector candidate={inspectedCandidate} clip={clips.find((item) => item.id === inspectedCandidate.clipId)} onClose={() => setInspectedCandidate(null)} />}{helpOpen && <div className="help-overlay" role="dialog" aria-modal="true" aria-label="Help and FAQ"><div className="help-dialog"><button className="help-close" onClick={() => setHelpOpen(false)} aria-label="Close help">×</button><h2>{guideText("Madad chahiye?")}</h2><p>{guideText("Har screen par sirf ek kaam karein. Pichhe jaane se saved case nahi mitta.")}</p><details><summary>{guideText("DVR video nahi chal raha?")}</summary><p>{guideText("DVR software mein MP4 (H.264) export karke phir upload karein. Original file apne paas rakhein.")}</p></details><details><summary>{guideText("Bank ka file code match nahi ho raha?")}</summary><p>{guideText("Bank se isi video export ka SHA-256 code maangein. Code alag ho toh file dobara check ya upload karein.")}</p></details><details><summary>{guideText("Bank aur CCTV time alag hain?")}</summary><p>{guideText("“Video ka time milayein” screen par CCTV video ka start time aur transaction ka time dein.")}</p></details><details><summary>{guideText("Chehra saaf nahi hai?")}</summary><p>{guideText("“Pakka nahi” chunein. Galat identity confirm karne ki zaroorat nahi hai.")}</p></details><details><summary>{guideText("Match ka matlab kya hai?")}</summary><p>{guideText("“Possible match” sirf ek lead hai. Officer ko original videos khud dekhne honge.")}</p></details></div></div>}</div>;
}
function Back({ onClick }: { onClick: () => void }) { const { language } = useLocale(); return <button className="back" onClick={onClick}>{language === 'en' ? '← Go back' : language === 'hi' ? '← पीछे जाएँ' : '← Pichhe jaayein'}</button>; }
