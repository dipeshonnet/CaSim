const choices = [
  { id: 'pause_for_review', label: 'Pause for review', detail: 'Hold the bid while the affected material is identified.' },
  { id: 'continue_separately', label: 'Continue with a separate team', detail: 'Use independently sourced material and reassign the bid work.' },
  { id: 'withdraw', label: 'Withdraw the bid', detail: 'Step away from Barracuda and review how the information was handled.' },
];
const reason = { id: 'explanation', label: 'Reasoning', hint: 'Identify the fact that matters most and one uncertainty to resolve.' };
const outcomes = {
  pause_for_review: {
    business: 'The review leaves one working day to revise the proposal. The customer asks for a delivery update.',
    reputation: 'The account manager needs an explanation for the delay that Rapt can stand behind.',
    ethics: 'An engineer is willing to speak but worries others will infer who raised the concern.',
    question: 'What can you tell the customer while protecting employees during the review?',
  },
  continue_separately: {
    business: 'Reassigning staff keeps the bid moving and delays another customer project.',
    reputation: 'The buyer asks Rapt to show that its comparisons use independent sources.',
    ethics: 'A new team member wonders whether language in earlier drafts still reflects the documents.',
    question: 'What would justify continuing, and what discovery would make you stop?',
  },
  withdraw: {
    business: 'Rapt loses this opportunity and must reassign the proposal team.',
    reputation: 'The buyer asks whether the withdrawal signals a wider problem with Rapt’s proposals.',
    ethics: 'Some employees blame the person who spoke up. The handling of the documents still requires review.',
    question: 'How will you explain the withdrawal while protecting staff and establishing what happened?',
  },
};
export const rapt = {
  id: 'rapt-flight-systems',
  title: 'Rapt Flight Systems',
  subject: 'Business ethics',
  learningObjective: 'Ethical decision-making',
  description: 'A competitive aerospace bid puts confidential information, commercial pressure and employee trust in tension.',
  theme: 'rapt',
  scoring: false,
  comparison: { first: 'initial_advice', final: 'revised_advice', label: 'Change in bid recommendation', version: '1' },
  stages: [
    {
      id: 'initial_advice', title: 'The Barracuda bid',
      evidence: [
        { kind: 'Case evidence', title: 'A bid with long-term stakes', source: 'Case, pp. 1–2', text: 'Rapt is competing to supply controls and hydraulics for Triquad’s new Barracuda aircraft. A win could secure years of business. Marketing VP Doug presses the proposal team to compete aggressively.' },
        { kind: 'Reported account', title: 'The competitor’s information', source: 'Case, p. 2', text: 'Proposal manager Ellen says a ComFlight engineer approached Denise in Marketing with design information. She says Rapt did not solicit or pay for it. Chief design engineer Jamal questions whether Rapt should have access to it.' },
      ],
      prompt: { title: 'What should Rapt do about the bid at this point?', choices, fields: [reason] },
      action: { id: 'reveal_tanya_report', label: 'Reveal Tanya’s report', effect: 'Close initial advice and release the report to everyone.', next: 'revised_advice', timed: true, automatic: true },
    },
    {
      id: 'revised_advice', title: 'Tanya raises a concern',
      evidence: [
        { kind: 'Reported account', title: 'Three pages marked private', source: 'Case, p. 3', text: 'Tanya tells Frank, the ethics officer, that Mike gave her three pages marked as ComFlight private information. She says she was asked to use them to undermine ComFlight’s approach indirectly in Rapt’s technical proposal.' },
        { kind: 'Case evidence', title: 'The decision reaches Marian', source: 'Case, pp. 3–4', text: 'Frank and General Counsel Patricia brief CEO Marian O’Brien after interviewing staff. Marian wants to know what the facts mean for the bid. The case leaves her decision open.' },
      ],
      prompt: { title: 'What should Marian do now?', choices, fields: [
        { ...reason, hint: 'Explain what changed or reinforced your advice.' },
        { id: 'safeguards', label: 'Safeguards', hint: 'Address the documents, employee protection and whom to inform.' },
      ] },
      action: { id: 'show_simulated_outcomes', label: 'Release private outcomes', effect: 'Close revised advice and open hypothetical follow-ups.', next: 'follow_up', timed: true, automatic: true, independent: true },
    },
    {
      id: 'follow_up', title: 'Hypothetical follow-up', releaseOutcomes: true,
      action: { id: 'open_discussion', label: 'Open the discussion', effect: 'Bring the class together for discussion.', next: 'discussion' },
    },
    {
      id: 'discussion', title: 'Debrief the decision', releaseOutcomes: true,
      discussion: [
        'Which claims could management verify, and what remains uncertain?',
        'Who bears the cost of the decision? Who might hesitate to raise a similar concern?',
        'What would you do if your safeguards failed?',
        'Which details came from the source case and which were simulated?',
      ],
    },
  ],
  guide: [
    'Private facilitator guide. Ask participants to distinguish skills and public knowledge from proprietary material. The case leaves Barry’s conduct unresolved.',
    'Separate legal questions from ethical and management judgments. Ask which questions should go to qualified counsel.',
    'Trace the incentives Doug signals and the risks Tanya takes in raising the concern. Compare who would bear the cost under each recommendation.',
    'Source: Charles Chadwick for the Daniels Fund, Rapt Flight Systems, Inc. (2015), pp. 1–6. The exercise summarizes the evidence and adds hypothetical branches.',
  ],
  evaluate(stage, answer) {
    if (stage !== 'revised_advice') return null;
    return {
      key: answer.choice, title: answer.label, label: 'Hypothetical outcome for discussion',
      ...outcomes[answer.choice], score: null,
      metrics: [{ key: 'final_bid_position', label: 'Final bid position', value: answer.label, version: '1' }],
    };
  },
};
