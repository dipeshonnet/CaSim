const options = [
  { id: 'manual_window', label: 'Use a manual dispatch window', detail: 'Stage two vehicles before the rain reaches the transfer station.' },
  { id: 'hold_fleet', label: 'Hold the fleet at the depot', detail: 'Keep vehicles together until a single safe departure is available.' },
];

export const signal = {
  id: 'signal-station',
  title: 'Signal Station',
  subject: 'Operations planning',
  learningObjective: 'Resource allocation under uncertainty',
  description: 'Allocate a small fleet during a weather disruption in this fictional dispatch exercise.',
  theme: 'signal',
  scoring: true,
  stages: [
    {
      id: 'dispatch', title: 'Storm response desk',
      evidence: [{ kind: 'Fictional dispatch bulletin', title: 'North transfer station', source: 'Simulated operations data',
        text: 'The storm will close one road. Two temperature-controlled loads need a pickup before the transfer station loses auxiliary power.' }],
      prompt: { title: 'How will you dispatch the fleet?', choices: options, fields: [
        { id: 'explanation', label: 'Dispatch note', hint: 'Name the bottleneck you are managing.' },
      ] },
      action: { id: 'publish_dispatch_log', label: 'Publish the dispatch log', next: 'arrival', effect: 'Close dispatch requests and show shipment outcomes.',
        automatic: true, timed: true, independent: true },
    },
    {
      id: 'arrival', title: 'Arrival board', releaseOutcomes: true,
      action: { id: 'open_operations_review', label: 'Open the operations review', next: 'review', effect: 'Discuss the dispatch trade-off.' },
    },
    {
      id: 'review', title: 'Shift handover', releaseOutcomes: true,
      discussion: ['What information would change your dispatch plan?', 'How would you prepare for the next weather interruption?'],
    },
  ],
  guide: ['The score is the number of simulated priority loads delivered on time. Ask students to explain which constraint caused the missed window.'],
  evaluate(_stage, answer) {
    const staged = answer.choice === 'manual_window';
    const score = staged ? 2 : 0;
    return { key: answer.choice, title: staged ? 'Two loads arrived on time' : 'Both loads missed the cutoff',
      label: 'Simulated dispatch outcome', score,
      question: 'What would you change in the next shift?',
      metrics: [{ key: 'on_time_loads', label: 'On-time loads', unit: 'loads', value: score, version: '1' }],
    };
  },
};
