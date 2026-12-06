import {
  buildApplicationPacket,
  createCandidateEvidenceModel,
} from "./application-document-system.js";

// Every generated section is assembled from the person's saved facts, the reviewed
// job record, and the career-service guidance listed here. No model writes claims.
export const CONTENT_GUIDANCE = {
  resume: [
    {
      name: "Harvard FAS Mignone Center for Career Success",
      url: "https://careerservices.fas.harvard.edu/resources/create-a-strong-resume/",
    },
    {
      name: "Harvard FAS, authentic résumé and cover letter guidance",
      url: "https://careerservices.fas.harvard.edu/ai-resumes-and-cover-letters/",
    },
  ],
  cover: [
    {
      name: "Harvard FAS, authentic résumé and cover letter guidance",
      url: "https://careerservices.fas.harvard.edu/ai-resumes-and-cover-letters/",
    },
    {
      name: "Harvard FAS résumé and cover letter guide",
      url: "https://careerservices.fas.harvard.edu/resources/gsas-masters-resume-cover-letter/",
    },
  ],
  interview: [
    {
      name: "University of Michigan University Career Center, interview preparation and STAR",
      url: "https://careercenter.umich.edu/content/interviewing-resources",
    },
    {
      name: "University of Washington Career and Internship Center, STAR method",
      url: "https://careers.uw.edu/resources/star-method-of-interviewing/",
    },
    {
      name: "CareerOneStop, getting ready for an interview",
      url: "https://www.careeronestop.org/JobSearch/Interview/get-ready.aspx",
    },
    {
      name: "U.S. Office of Personnel Management, structured interview guide",
      url: "https://www.opm.gov/policy-data-oversight/assessment-and-selection/structured-interviews/guide/",
    },
  ],
  clinicalInterview: [
    {
      name: "University of Washington Career and Internship Center, STAR method",
      url: "https://careers.uw.edu/resources/star-method-of-interviewing/",
    },
    {
      name: "National Council of State Boards of Nursing, telehealth nursing practice",
      url: "https://www.ncsbn.org/public-files/14_Telehealth.pdf",
    },
  ],
};

export const CONTENT_RULES = Object.freeze([
  "Use only saved profile details, user answers, reviewed match evidence, and facts from the job record.",
  "Do not invent employers, dates, qualifications, results, metrics, tools, motivations, or personal qualities.",
  "Use specific, concise, fact-based résumé language and tailor ordering to the job.",
  "Use a cover letter to connect an actual background fact to a stated job need. Do not claim a personal motivation unless the person supplied it.",
  "Build interview questions from the job responsibilities. Give practical response guidance and keep personal examples tied to the person’s supplied facts.",
  "Keep source guidance visible in the Site, separate from documents meant for an employer.",
]);

const NAME = (profile, resume) => {
  const resumeName = clean(resume?.name);
  if (resumeName) return resumeName;
  const displayName = clean(profile?.display_name || "");
  return ["good work member", "my profile"].includes(
    displayName.toLocaleLowerCase(),
  )
    ? ""
    : displayName;
};
const clean = (value) => String(value ?? "").trim();
const asList = (value) =>
  Array.isArray(value)
    ? value.map(clean).filter(Boolean)
    : clean(value)
        .split(/[\n,;]+/)
        .map((item) => item.trim())
        .filter(Boolean);
const asParagraphs = (value) =>
  Array.isArray(value)
    ? value.map(clean).filter(Boolean)
    : clean(value)
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean);
const factKey = (value) =>
  clean(value)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const unique = (values) => {
  const seen = new Set();
  return values.map(clean).filter((value) => {
    const key = factKey(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const skillKey = (value) =>
  factKey(value)
    .split(" ")
    .map(
      (word) =>
        ({
          customers: "customer",
          appointments: "appointment",
          scheduling: "schedule",
          scheduled: "schedule",
          organized: "organize",
          organizing: "organize",
          organization: "organize",
          systems: "system",
          payments: "payment",
          processing: "process",
          processed: "process",
          registers: "register",
        })[word] || word,
    )
    .sort()
    .join(" ");
const uniqueSkills = (values) => {
  const seen = new Set();
  return values.map(clean).filter((value) => {
    const key = skillKey(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const contentWords = (value) =>
  factKey(value)
    .split(" ")
    .map(
      (word) =>
        ({
          customers: "customer",
          appointments: "appointment",
          scheduling: "schedule",
          scheduled: "schedule",
          organizing: "organize",
          organized: "organize",
          organization: "organize",
          payments: "payment",
          processing: "process",
          processed: "process",
        })[word] || word,
    )
    .filter(
      (word) =>
        word.length > 2 &&
        ![
          "and",
          "the",
          "for",
          "with",
          "from",
          "that",
          "this",
          "your",
          "you",
          "had",
          "has",
          "have",
          "was",
          "were",
        ].includes(word),
    );
const overlapsAtLeastHalf = (shorter, longer) => {
  const small = new Set(contentWords(shorter));
  const large = new Set(contentWords(longer));
  if (small.size < 3 || small.size >= large.size) return false;
  return (
    [...small].filter((word) => large.has(word)).length / small.size >= 0.5
  );
};
const naturalList = (values) => {
  const items = unique(values);
  if (items.length < 2) return items[0] || "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
};
const factText = (value) =>
  clean(
    typeof value === "string"
      ? value
      : value?.fact ||
          value?.reason ||
          value?.text ||
          value?.detail ||
          value?.message ||
          "",
  );
const splitLines = (value) =>
  clean(value)
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);

const TASK_LABELS = {
  "Helping customers": "Customer service",
  "Taking payments": "Payment processing",
  "Preparing products or orders": "Product and order preparation",
  "Restocking supplies": "Stock replenishment",
  "Working during busy periods": "Work during busy periods",
  "Helping teammates": "Team support",
  "Using a register or software":
    "Point-of-sale systems and workplace software",
};

function profileFacts(profile, refinements = {}) {
  const constraints = profile?.constraints_json || {};
  const interests = constraints.career_interests || {};
  const resume =
    refinements?.resume_profile?.value_json || constraints.resume_profile || {};
  return {
    profile,
    resume,
    skills: uniqueSkills([
      ...asList(resume.skills),
      ...asList(constraints.skills_strengths),
      ...asList(interests.strengths),
    ]),
    tasks: unique(asList(interests.tasks_done)),
    experience: (() => {
      const saved = asParagraphs(resume.experience);
      const notes = asParagraphs(interests.experience_notes).flatMap((note) =>
        asParagraphs(note),
      );
      const supplemental = notes.filter(
        (note) =>
          !saved.some(
            (item) =>
              factKey(item).includes(factKey(note)) ||
              overlapsAtLeastHalf(note, item),
          ),
      );
      return [...saved, ...supplemental];
    })(),
    projects: asParagraphs(resume.projects),
    applicationIntent: clean(
      constraints.application_intent || interests.application_intent || "",
    ),
    applicationPerspective: clean(
      constraints.application_perspective ||
        interests.application_perspective ||
        "",
    ),
    certifications: asParagraphs(resume.certifications),
    education: unique([
      ...asParagraphs(resume.education),
      ...asParagraphs(constraints.education_training),
    ]),
  };
}

const ACTION_START =
  /^(?:i\s+)?(?:lead|oversee|manage|coordinate|develop|plan|support|maintain|prepare|analyze|implement|review|track|train|write|design|build|teach|supervise|serve|deliver|create|administer|ensure|facilitate|improve|provide|conduct|evaluate|document|monitor|refer|arrange|schedule|assist|organize|process|handle|identify|assess|resolve|respond|research|operate|follow|adapt|prioritize|screened|identified|provided|worked|delivered|coordinated|directed|enhanced|conducted|collaborated|utilized|used|assessed|negotiated|created|maintained|managed|supported|led|developed|implemented|evaluated|educated|documented|monitored|referred|arranged|facilitated|improved|organized|scheduled|trained|advised|counseled|served|administered|reviewed|prepared|completed|performed|communicated|resolved|responded|tracked|planned|audited|supervised|taught|built|designed|analyzed|researched|operated|processed|handled|assisted|ensured|followed|adapted|prioritized|collated|recorded|instructed|cared|helped|volunteered|devised|oversaw|established|launched|expanded|authored|presented)\b/i;
const DATE_ONLY =
  /^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s-]+)?\d{4}\s*(?:-|–|to)\s*(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s-]+)?\d{4}$/i;
const INCOMPLETE_ENDING =
  /\b(?:a|an|the|and|or|but|to|for|of|with|by|in|at|from|through|including|multiple|annual|various|several|effective|continued|comprehensive|complex|appropriate|relevant|specific|new|as|while)\s*$/i;

function isIncompleteEvidence(value, requireCompleteBullet = false) {
  const raw = clean(value).replace(/^[•●▪◦*\-]\s*/, "");
  const hasSentenceEnd = /[.!?]["')\]]*$/.test(raw);
  const text = raw.replace(/[.!?]+["')\]]*$/, "");
  const words = text.split(/\s+/).filter(Boolean);
  return (
    (requireCompleteBullet && !hasSentenceEnd && words.length < 7) ||
    INCOMPLETE_ENDING.test(text) ||
    /[,;:]\s*$/.test(text)
  );
}

function experienceEvidence(facts) {
  const candidates = [];
  let pending = "";
  const flush = () => {
    if (pending) candidates.push(pending);
    pending = "";
  };
  for (const value of unique([...facts.experience, ...facts.projects])) {
    const lines = clean(value)
      .split(/\r?\n/)
      .flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z])/))
      .map((line) => line.trim())
      .filter(Boolean);
    for (const raw of lines) {
      const line = raw.replace(/^[•●▪◦*\-]\s*/, "");
      if (DATE_ONLY.test(line)) {
        flush();
        continue;
      }
      if (ACTION_START.test(line)) {
        flush();
        pending = line;
      } else if (pending) {
        pending = `${pending.replace(/[\s.!?]+$/, "")} ${line}`;
      }
      if (pending && /[.!?]["')\]]*$/.test(pending)) flush();
    }
  }
  flush();
  return unique(candidates).filter((value) => {
    const line = clean(value).replace(/^[•●▪◦*\-]\s*/, "");
    const words = contentWords(line);
    return (
      words.length >= 5 &&
      !DATE_ONLY.test(line) &&
      !isIncompleteEvidence(line, true) &&
      ACTION_START.test(line) &&
      !/^\d/.test(line)
    );
  });
}

function experienceRelevance(value, job) {
  // Match the posting itself. Score evidence can belong to a different
  // profile when an owner switches accounts and must not steer a document.
  const roleWords = new Set(
    contentWords(
      [job?.title, job?.description, job?.requirements]
        .filter(Boolean)
        .join(" "),
    ),
  );
  return contentWords(value).reduce(
    (score, word) => score + (roleWords.has(word) ? 1 : 0),
    0,
  );
}

function relevantExperience(facts, job) {
  return experienceEvidence(facts)
    .map((value, index) => ({
      value,
      index,
      score: experienceRelevance(value, job),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.value);
}

function prioritizeExperienceBlocks(blocks, job) {
  const result = [];
  for (let index = 0; index < blocks.length;) {
    if (blocks[index].type !== "bullet") {
      result.push(blocks[index++]);
      continue;
    }
    const run = [];
    while (index < blocks.length && blocks[index].type === "bullet")
      run.push(blocks[index++]);
    result.push(
      ...run
        .map((block, order) => ({
          block,
          order,
          score: experienceRelevance(block.text, job),
        }))
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .map((item) => item.block),
    );
  }
  return result;
}

function firstPersonEvidence(value) {
  const text = clean(value).replace(/^[•●▪◦*\-]\s*/, "");
  if (/^i\s+/i.test(text))
    return `${text.charAt(0).toUpperCase()}${text.slice(1).replace(/[.!?]+$/, "")}.`;
  if (!ACTION_START.test(text)) return "";
  return `I ${text.charAt(0).toLowerCase()}${text.slice(1).replace(/[.!?]+$/, "")}.`;
}

function gerundEvidence(value) {
  const text = clean(value)
    .replace(/^[•●▪◦*\-]\s*/, "")
    .replace(/[.!?]+$/, "");
  const actionVerbs =
    "screened|identified|provided|worked|delivered|coordinated|directed|enhanced|conducted|collaborated|utilized|used|assessed|negotiated|created|maintained|managed|supported|led|developed|implemented|evaluated|educated|documented|monitored|referred|arranged|facilitated|improved|organized|scheduled|trained|advised|counseled|served|administered|reviewed|prepared|completed|performed|communicated|resolved|responded|tracked|planned|audited|supervised|taught|built|designed|analyzed|researched|operated|processed|handled|assisted|ensured|followed|adapted|prioritized|recorded|instructed|cared|helped|volunteered|kept";
  const match = text.match(new RegExp(`^(${actionVerbs})\\b(.*)$`, "i"));
  if (!match) return "";
  const irregular = {
    led: "leading",
    built: "building",
    taught: "teaching",
    made: "making",
    helped: "helping",
    volunteered: "volunteering",
    kept: "keeping",
  };
  const toGerund = (word) => {
    const lower = word.toLowerCase();
    if (irregular[lower]) return irregular[lower];
    if (lower.endsWith("ied")) return `${lower.slice(0, -3)}ying`;
    if (lower.endsWith("ed")) return `${lower.slice(0, -2)}ing`;
    return lower;
  };
  return text
    .replace(new RegExp(`\\b(${actionVerbs})\\b`, "gi"), toGerund)
    .replace(/^i\\s+/i, "")
    .trim();
}

export function suggestedInterviewAnswer(item, profile, refinements = {}) {
  const facts = profileFacts(profile, refinements);
  const rankedExperience = relevantExperience(facts, {
    title: item?.question,
    description: item?.guidance,
    requirements: item?.profileFact,
  });
  const experience = interviewProfileEvidence(item, rankedExperience);
  const answerFromFact = firstPersonEvidence(experience);
  const listedFacts = unique([
    ...facts.tasks.map((task) => TASK_LABELS[task] || task),
    ...facts.skills,
  ]);
  if (item?.id === "introduction") {
    if (experience) {
      return {
        answer: answerFromFact,
        coaching: "Add your reason for applying in your own words.",
      };
    }
    if (listedFacts.length) {
      return {
        answer: `My background includes ${naturalList(listedFacts.slice(0, 3)).toLowerCase()}.`,
        coaching:
          "Connect one of these strengths to a responsibility in the role. Mention a reason for applying only if it is true for you.",
      };
    }
    return {
      answer: "",
      coaching:
        "Add one experience or skill you have shared, then connect it to a responsibility in the role. Mention a reason for applying only if it is true for you.",
    };
  }
  if (item?.id === "customer-example") {
    const fact = experience.replace(/[.!?]+$/, "");
    return {
      answer: fact ? firstPersonEvidence(fact) : "",
      coaching:
        "Add one real customer example: what the person needed, what you did, and what happened.",
    };
  }
  if (item?.id === "systems-accuracy") {
    const fact = experience;
    return {
      answer: fact ? firstPersonEvidence(fact) : "",
      coaching: fact
        ? "Name the system or process you actually used, then explain how you learned it and checked the details."
        : "Name a system or process you have actually used. If you have not used one, say so and explain how you would follow training.",
    };
  }
  if (item?.id === "busy-period") {
    const fact = experience;
    return {
      answer: firstPersonEvidence(fact),
      coaching:
        "Add one true busy-period example. Explain what needed attention, what you did first, and what happened.",
    };
  }
  return {
    answer: answerFromFact,
    coaching:
      "Add one specific, true example that answers the question, including what you did and what happened.",
  };
}

function interviewProfileEvidence(item, rankedExperience) {
  if (item?.id === "customer-example")
    return (
      rankedExperience.find((value) =>
        /\b(customers?|clients?|guests?|service|payments?|purchases?|shoppers?)\b/i.test(
          value,
        ),
      ) || ""
    );
  if (item?.id === "busy-period")
    return (
      rankedExperience.find((value) =>
        /\b(busy|high[- ]volume|multiple|several|competing|priorit|deadline|concurrent|peak period|fast[- ]paced)\b/i.test(
          value,
        ),
      ) || ""
    );
  if (item?.id === "systems-accuracy")
    return (
      rankedExperience.find((value) =>
        /schedul|record|software|computer|calendar|system|organ|detail|document|chart|patient/i.test(
          value,
        ),
      ) || ""
    );
  return rankedExperience[0] || "";
}

export function resolveInterviewAnswer(answers, id, suggestion = "") {
  const response = answers?.responses?.[id];
  if (typeof response === "string" && answers?.edited_responses?.includes(id))
    return response;
  if (typeof response === "string") {
    const staleDateDraft =
      /^i have experience with\s+(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s-]+)?\d{4}\s*(?:-|–|to)\s*(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s-]+)?\d{4}[.!]?$/i.test(
        response.trim(),
      );
    if (!staleDateDraft && !isIncompleteEvidence(response)) return response;
  }
  if (
    id === "introduction" &&
    typeof answers?.why === "string" &&
    answers.why &&
    !/^i have experience with\s+(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s-]+)?\d{4}\s*(?:-|–|to)\s*(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s-]+)?\d{4}[.!]?$/i.test(
      answers.why.trim(),
    )
  )
    return answers.why;
  if (id === "customer-example") {
    const parts = [answers?.situation, answers?.action, answers?.result].filter(
      (value) => typeof value === "string" && value.trim(),
    );
    if (parts.length) return parts.join(" ");
  }
  return typeof suggestion === "string" ? suggestion : suggestion?.answer || "";
}

export function draftApplicationAnswer(
  question,
  job,
  profile,
  refinements = {},
) {
  const prompt = clean(question).toLowerCase();
  if (!prompt)
    return {
      answer: "",
      coaching: "",
      needs: "Paste one application question first.",
    };
  const facts = profileFacts(profile, refinements);
  const interests = profile?.constraints_json?.career_interests || {};
  const jobTitle = clean(job?.title) || "this role";
  const experience = experienceEvidence(facts);
  const experienceAnswer = firstPersonEvidence(experience[0] || "");

  if (
    /\b(years? of experience|employment gap|gap in (?:your )?employment|reason for leaving|why did you leave|current salary|current pay)\b/.test(
      prompt,
    )
  ) {
    return {
      answer: "",
      coaching: "",
      needs:
        "This question asks for a specific personal detail that is not recorded in the profile. Add your accurate information before drafting.",
    };
  }
  if (
    /\b(availability|available|what days|which days|what hours|when can you work|can you work|willing to work|able to work|start date|when could you start|work weekends|work nights)\b/.test(
      prompt,
    )
  ) {
    return {
      answer: "",
      coaching: "",
      needs:
        "Add the days and times you are actually available. Your preferred schedule does not confirm your availability.",
    };
  }
  if (
    /\b(work authorization|authorized to work|legally (?:eligible|permitted)|eligible to work|sponsorship|visa status|work visa|citizenship|security clearance|background check)\b/.test(
      prompt,
    )
  ) {
    return {
      answer: "",
      coaching: "",
      needs:
        "This needs a personal or legal detail that is not in your work profile. Add your accurate answer before drafting.",
    };
  }
  if (
    /\b(salary expectation|pay expectation|desired salary|desired pay|hourly rate|minimum pay|compensation expectation|what pay|what salary|pay range)\b/.test(
      prompt,
    )
  ) {
    const pay = clean(
      interests.pay || profile?.constraints_json?.pay_preferences,
    );
    return pay
      ? {
          answer: `My minimum pay preference is ${pay}.`,
          coaching:
            "Check that this is still the amount you want to share with this employer.",
          needs: "",
        }
      : {
          answer: "",
          coaching: "",
          needs:
            "Add the pay range you want to share. The site will not guess a number.",
        };
  }
  if (
    /\b(education|degree|diploma|school|certification|certificate|qualification)\b/.test(
      prompt,
    )
  ) {
    const education = facts.education[0];
    return education
      ? {
          answer: `My education and training include ${education.replace(/[.!?]+$/, "")}.`,
          coaching: "",
          needs: "",
        }
      : {
          answer: "",
          coaching: "",
          needs:
            "Add your education or training in Preferences before answering this question.",
        };
  }
  if (
    /\b(strength|strengths|skill|skills|good at|bring to this role|good fit|qualified for)\b/.test(
      prompt,
    )
  ) {
    const skills = uniqueSkills([
      ...facts.skills,
      ...facts.tasks.map((task) => TASK_LABELS[task] || task),
    ]).slice(0, 3);
    return skills.length
      ? {
          answer: `My relevant skills include ${naturalList(skills).toLowerCase()}.`,
          coaching: `Connect one of these skills to a duty in the ${jobTitle} posting.`,
          needs: "",
        }
      : {
          answer: "",
          coaching: "",
          needs:
            "Add a skill or strength in Preferences before drafting this answer.",
        };
  }
  if (
    /\b(why (?:are you interested|do you want|did you apply|do you want to work|are you applying)|why this (?:job|role|position)|why (?:our|this) company|what interests you)\b/.test(
      prompt,
    )
  ) {
    if (!experienceAnswer)
      return {
        answer: "",
        coaching: "",
        needs:
          "Add relevant experience or skills in Preferences before drafting. Add your own reason for applying only if it is true for you.",
      };
    return {
      answer: `${experienceAnswer.replace(/[.!?]+$/, "")}. That experience connects to the ${jobTitle} role${clean(job?.employer) ? ` at ${clean(job.employer)}` : ""}.`,
      coaching:
        "Add your personal reason for applying only if it is true for you.",
      needs: "",
    };
  }
  const asksForExample =
    /\b(tell me about a time|describe a time|give an example|example of a time|how did you handle)\b/.test(
      prompt,
    );
  const asksForNamedTool =
    /\b(which|what|name|software|system|platform|application)\b/.test(prompt) &&
    /\b(used|know|familiar|experience|worked with)\b/.test(prompt);
  const customerQuestion = /\b(customer|client|guest|patient|service)\b/.test(
    prompt,
  );
  const systemQuestion =
    /\b(system|software|computer|schedule|appointment|organized|organization|records|details)\b/.test(
      prompt,
    );
  const experienceQuestion =
    /\b(experience|background|career|work history|previous role|previous job)\b/.test(
      prompt,
    );
  const match = customerQuestion
    ? experienceEvidence(facts).find((item) =>
        /customer|client|guest|patient|service|retail/i.test(item),
      ) || ""
    : systemQuestion
      ? experienceEvidence(facts).find((item) =>
          /schedul|record|software|computer|calendar|system|organ|detail/i.test(
            item,
          ),
        ) ||
        facts.skills.find((item) =>
          /schedul|record|software|computer|calendar|system|organ|detail/i.test(
            item,
          ),
        )
      : asksForExample || experienceQuestion
        ? experience
        : "";
  const supported = match
    ? typeof match === "string"
      ? match
      : TASK_LABELS[match] || match
    : "";
  if (supported) {
    return {
      answer: interviewDraftSentence(supported),
      coaching: asksForExample
        ? "Add the real situation, what you did, and what happened. The profile does not contain those details."
        : asksForNamedTool && systemQuestion
          ? "The profile does not name a specific system. Add its name only if you have actually used it."
          : "",
      needs: "",
    };
  }
  return {
    answer: "",
    coaching: "",
    needs:
      "This question needs details that are not in the profile. Add the relevant information in Preferences before drafting so the answer addresses the question accurately.",
  };
}

function matchFacts(job) {
  return (Array.isArray(job?.score_evidence) ? job.score_evidence : [])
    .map(factText)
    .filter(Boolean)
    .filter((item) => !/^about the employer:/i.test(item));
}

function personalMatchFact(evidence) {
  const item = evidence.find((value) =>
    /experience.+connects? to (?:the )?role/i.test(value),
  );
  if (!item) return "";
  const match = item.match(/^(.+?)\s+connects? to (?:the )?role/i);
  return match ? match[1].trim().replace(/[.\s]+$/, "") : "";
}

function taskOrderForJob(tasks, job) {
  const role =
    `${job?.title || ""} ${job?.description || ""} ${job?.requirements || ""}`.toLowerCase();
  const priority = (task) => {
    const text = `${task} ${TASK_LABELS[task] || ""}`.toLowerCase();
    let score = 0;
    if (
      /customer|guest|client|front desk|reception|beauty|service|sales/.test(
        role,
      ) &&
      /customer|payment|team/.test(text)
    )
      score += 3;
    if (
      /schedule|coordinator|assistant|office|appointment/.test(role) &&
      /organ|software|payment/.test(text)
    )
      score += 3;
    if (
      /stock|warehouse|inbound|inventory|order/.test(role) &&
      /stock|order|product/.test(text)
    )
      score += 3;
    return score;
  };
  return [...tasks].sort((a, b) => priority(b) - priority(a));
}

// A posting is a source of selection criteria, never of candidate claims.
// Score each saved accomplishment against the role and its actual duties.
const DOCUMENT_STOP_WORDS = new Set([
  "about",
  "across",
  "also",
  "among",
  "based",
  "business",
  "candidate",
  "company",
  "demonstrate",
  "develop",
  "developed",
  "direct",
  "directly",
  "effective",
  "ensure",
  "excellent",
  "experience",
  "full",
  "have",
  "including",
  "individual",
  "lead",
  "leading",
  "leadership",
  "looking",
  "manage",
  "managed",
  "management",
  "multiple",
  "other",
  "position",
  "professional",
  "provide",
  "required",
  "responsible",
  "role",
  "strong",
  "success",
  "team",
  "teams",
  "their",
  "these",
  "using",
  "work",
  "working",
  "years",
]);
const documentTerms = (value) =>
  contentWords(value).filter((word) => !DOCUMENT_STOP_WORDS.has(word));
function documentEvidenceScore(value, job, order = 0) {
  const words = new Set(documentTerms(value));
  const role = new Set(documentTerms(job?.title));
  const duties = new Set(documentTerms(job?.requirements));
  const detail = new Set(documentTerms(job?.description));
  let score = 0;
  for (const word of words)
    score +=
      (role.has(word) ? 5 : 0) +
      (duties.has(word) ? 3 : 0) +
      (detail.has(word) ? 1 : 0);
  // A concrete scale or result is more useful than an unqualified duty.
  if (
    /\b\d+(?:\.\d+)?(?:%|m|k| schools?| sites?| staff| students?| authorizers?)\b|\$\s*\d/i.test(
      value,
    )
  )
    score += 4;
  if (
    /\b(increased|reduced|improved|secured|grew|launched|expanded|achieved)\b/i.test(
      value,
    )
  )
    score += 2;
  return score - order * 0.04;
}

function publicationExperience(source, version, job) {
  const parsed = normalizedExperienceBlocks(source, version);
  const groups = [];
  let prefix = [];
  for (const block of parsed) {
    if (block.type === "subheading")
      groups.push({ heading: block, employer: null, bullets: [], other: [] });
    else if (!groups.length) prefix.push(block);
    else if (
      block.type === "paragraph" &&
      !groups.at(-1).employer &&
      !groups.at(-1).bullets.length
    )
      groups.at(-1).employer = block;
    else if (block.type === "bullet") groups.at(-1).bullets.push(block);
    else groups.at(-1).other.push(block);
  }
  if (!groups.length) return prioritizeExperienceBlocks(parsed, job);
  const output = [...prefix];
  for (const [index, group] of groups.entries()) {
    const ranked = group.bullets
      .filter((block) => !ambiguousInstitutionAge(block.text))
      .map((block, order) => ({
        block,
        order,
        score: documentEvidenceScore(block.text, job, order),
      }))
      .sort((a, b) => b.score - a.score || a.order - b.order);
    // Preserve chronology, but give scarce page space to relevant, concrete work.
    // Keep every dated role visible while aggressively editing its evidence
    // to fit a readable one-page résumé. Recent roles carry more detail.
    const limit = index < 3 ? 3 : 2;
    output.push(group.heading);
    if (group.employer) output.push(group.employer);
    output.push(
      ...ranked.slice(0, limit).map((item) => item.block),
      ...group.other,
    );
  }
  return output;
}

function tailoredSummary(job, facts, experience) {
  const target = `${clean(job?.title)} ${clean(job?.description)} ${clean(job?.requirements)}`;
  const capabilities = resumeCapabilities(job, facts, experience);
  if (!capabilities.length) return "";
  const roleGroups = [];
  for (const block of experience) {
    if (block.type === "subheading")
      roleGroups.push({
        title: splitExperienceHeading(block.text).title,
        evidence: [],
      });
    else if (block.type === "bullet" && roleGroups.length)
      roleGroups.at(-1).evidence.push(block.text);
  }
  const roles = roleGroups
    .map((item, index) => ({
      ...item,
      index,
      score: documentEvidenceScore(
        `${item.title} ${item.evidence.join(" ")}`,
        job,
      ),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 2)
    .map((item) => item.title)
    .filter(Boolean);
  const leadership = roles.some((role) =>
    /\b(?:director|manager|lead|head|principal|supervisor)\b/i.test(role),
  );
  const descriptor =
    /operat/i.test(target) && leadership
      ? "Operations leader"
      : /customer|service|front desk/i.test(target) &&
          capabilities.includes("Customer service")
        ? "Customer service professional"
        : "Professional";
  const phrases = {
    "Operations management": "managing daily operations",
    "Reporting and compliance": "overseeing reporting and compliance",
    Reporting: "overseeing reporting",
    "Team leadership and coaching": "leading and coaching teams",
    "Stakeholder relationships": "building stakeholder relationships",
    "Systems and process improvement": "developing systems and processes",
    "Scheduling and coordination": "coordinating schedules and logistics",
    "Education program leadership": "leading education programs",
    "Customer service": "serving customers and clients",
    "Payment processing": "processing payments",
  };
  const selected = capabilities.slice(0, 3).map((item) => phrases[item]);
  return `${descriptor} with experience ${naturalList(selected)}.${roles.length ? ` Previous roles include ${naturalList(roles)}.` : ""}`;
}

function resumeCapabilities(job, facts, experience) {
  const evidence = [
    documentBlocksText(experience),
    ...facts.skills,
    ...facts.tasks,
    ...asList(facts.resume.skills_blocks?.map((block) => block.text)),
  ].join(" ");
  const target = `${clean(job?.title)} ${clean(job?.description)} ${clean(job?.requirements)}`;
  const categories = [
    {
      label: "Operations management",
      evidence: /operat|day.to.day|workflow/i,
      target: /operat|process|workflow/i,
    },
    {
      label: "Reporting and compliance",
      evidence:
        /(?:report[\s\S]*compliance|compliance[\s\S]*report|report[\s\S]*audit|audit[\s\S]*report)/i,
      target: /report|compliance|audit/i,
    },
    { label: "Reporting", evidence: /report/i, target: /report|data|analys/i },
    {
      label: "Team leadership and coaching",
      evidence: /coach|supervis.{0,25}team|manag.{0,25}team|lead.{0,25}team/i,
      target: /lead|manag|supervis|coach|team/i,
    },
    {
      label: "Stakeholder relationships",
      evidence: /stakeholder|famil|client|community|outreach/i,
      target: /stakeholder|client|relationship|service/i,
    },
    {
      label: "Systems and process improvement",
      evidence: /system|protocol|implement|optimiz|improv|workflow/i,
      target: /system|process|improv|implement/i,
    },
    {
      label: "Scheduling and coordination",
      evidence: /schedul|coordinat|calendar|logistic/i,
      target: /schedul|coordinat|logistic/i,
    },
    {
      label: "Education program leadership",
      evidence: /school|student|curriculum|teacher|educat/i,
      target: /school|student|curriculum|teacher|educat/i,
    },
    {
      label: "Customer service",
      evidence: /customer|client|service|famil/i,
      target: /customer|client|service/i,
    },
    {
      label: "Payment processing",
      evidence: /payment|register|transaction/i,
      target: /payment|register|transaction/i,
    },
  ];
  const hasCombinedReporting = categories
    .find((item) => item.label === "Reporting and compliance")
    .evidence.test(evidence);
  return categories
    .filter(
      (item) =>
        item.evidence.test(evidence) &&
        (item.label !== "Reporting" || !hasCombinedReporting) &&
        (item.label !== "Education program leadership" ||
          item.target.test(target)),
    )
    .map((item, index) => ({
      ...item,
      index,
      score: item.target.test(target) ? 2 : 0,
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 5)
    .map((item) => item.label);
}

function publicationEducation(source) {
  const blocks = Array.isArray(source) ? source : resumeBlocksFromText(source);
  const raw = blocks
    .map((block) => clean(block?.text))
    .filter(Boolean)
    .join("\n");
  const entries = splitDatedEducationEntries(raw);
  return entries.flatMap((entry) => {
    const joined = entry
      .replace(/\s*\n\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const match = joined.match(
      /^((?:(?:0?[1-9]\s*\/\s*)?(?:19|20)\d{2})\s*[–—-]\s*(?:(?:0?[1-9]\s*\/\s*)?(?:19|20)\d{2}|present|current))\s+(.+)$/i,
    );
    if (!match)
      return [{ type: "paragraph", text: joined.replace(/\s*\|\s*/g, " · ") }];
    const [, dates, detail] = match;
    const location = detail.match(
      /^(.+?)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*,\s*[A-Z]{2})\s+((?:University|College|School|Institute|Academy)\b.+)$/,
    );
    if (!location)
      return [
        {
          type: "paragraph",
          text: `${detail.replace(/\s*\|\s*/g, " · ")} · ${dates}`,
        },
      ];
    const [, qualification, city, institution] = location;
    const [subject, degree] = qualification.split(/\s*\|\s*/);
    const heading = degree
      ? `${degree.replace(/\(\s+/g, "(")}, ${subject}`
      : subject;
    return [
      { type: "subheading", text: heading },
      { type: "paragraph", text: `${institution} · ${city} · ${dates}` },
    ];
  });
}

function buildResume(job, facts) {
  const resume = facts.resume;
  const tasks = taskOrderForJob(facts.tasks, job).map(
    (task) => TASK_LABELS[task] || task,
  );
  const skills = uniqueSkills([...tasks, ...facts.skills])
    .map((value, index) => ({
      value,
      index,
      score: experienceRelevance(value, job),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.value);
  const blocks = (value, kind = "paragraph") =>
    resumeBlocksFromText(value, kind);
  // A supplied work-history line must not disappear because it resembles a skill.
  const experience = publicationExperience(
    resume.experience_blocks?.length
      ? resume.experience_blocks
      : facts.experience,
    resume.experience_format_version,
    job,
  );
  const projects =
    Array.isArray(resume.projects_blocks) && resume.projects_blocks.length
      ? resume.projects_blocks
      : blocks(facts.projects, "bullet");
  const education = publicationEducation(
    Array.isArray(resume.education_blocks) && resume.education_blocks.length
      ? resume.education_blocks
      : blocks(facts.education, "paragraph"),
  );
  const certifications =
    Array.isArray(resume.certifications_blocks) &&
    resume.certifications_blocks.length
      ? resume.certifications_blocks
      : blocks(facts.certifications, "bullet");
  const capabilities = resumeCapabilities(job, facts, experience);
  const skillBlocks = capabilities.length
    ? capabilities.slice(0, 4).map((text) => ({ type: "bullet", text }))
    : skills
        .filter((text) => !/\b(?:I am|I'm|my|me)\b/i.test(text))
        .slice(0, 4)
        .map((text) => ({ type: "bullet", text }));
  const summary = tailoredSummary(job, facts, experience);
  const sections = [
    ...(NAME(facts.profile, resume)
      ? [{ heading: "Name", text: NAME(facts.profile, resume) }]
      : []),
    ...(resume.contact
      ? [{ heading: "Contact", text: clean(resume.contact) }]
      : []),
    ...(resume.headline
      ? [{ heading: "Professional headline", text: clean(resume.headline) }]
      : []),
    ...(summary
      ? [
          {
            heading: "Professional summary",
            text: summary,
            blocks: blocks(summary),
          },
        ]
      : []),
    ...(experience.length
      ? [
          {
            heading: "Experience",
            text: documentBlocksText(experience),
            blocks: experience,
          },
        ]
      : []),
    ...(projects.length
      ? [
          {
            heading: "Projects and community experience",
            text: documentBlocksText(projects),
            blocks: projects,
          },
        ]
      : []),
    ...(skillBlocks.length
      ? [
          {
            heading: "Relevant skills",
            text: documentBlocksText(skillBlocks),
            items: skillBlocks.map((item) => ({
              label: "",
              detail: item.text,
            })),
            blocks: skillBlocks,
          },
        ]
      : []),
    ...(education.length
      ? [
          {
            heading: "Education and training",
            text: documentBlocksText(education),
            blocks: education,
          },
        ]
      : []),
    ...(certifications.length
      ? [
          {
            heading: "Certifications",
            text: documentBlocksText(certifications),
            blocks: certifications,
          },
        ]
      : []),
  ];
  return sections;
}

const ACTION_LINE =
  /^(?:i\s+)?(?:manage|coordinate|develop|plan|support|maintain|prepare|analyze|implement|review|track|train|write|design|build|teach|supervise|serve|deliver|create|administer|ensure|facilitate|improve|provide|conduct|evaluate|document|monitor|refer|arrange|schedule|assist|organize|process|handle|identify|assess|resolve|respond|research|operate|follow|adapt|prioritize|screened|identified|provided|worked|delivered|coordinated|directed|direct|enhanced|conducted|collaborated|utilized|used|assessed|negotiated|created|maintained|managed|supported|led|lead|developed|implemented|evaluated|educated|documented|monitored|referred|arranged|facilitated|improved|organized|scheduled|trained|advised|counseled|served|administered|reviewed|prepared|completed|performed|communicated|resolved|responded|tracked|planned|audited|supervised|taught|built|designed|analyzed|researched|operated|processed|handled|assisted|ensured|followed|adapted|prioritized|collated|recorded|instructed|cared|helped|volunteered|devised|acted|wrote|recognized|earned|achieved|increased|grew|oversaw|oversee|established|launched|spearheaded|streamlined|mentored|influenced|secured|expanded|reduced|informed|adopted|authored|presented)\b/i;
const EXPERIENCE_DATE_START =
  /^(?:(?:0?[1-9]|1[0-2])\s*\/\s*)?(?:19|20)\d{2}\b/i;
const TITLE_FIRST_DATES =
  /^(.{2,100}?),\s*((?:19|20)\d{2}\s*(?:(?:to|[-–])\s*(?:(?:19|20)\d{2}|present|current)))(?:[.:]\s*(.*))?$/i;

export function resumeBlocksFromText(value, kind = "paragraph") {
  const sourceText = (
    Array.isArray(value)
      ? value.map((item) => String(item ?? "")).join("\n")
      : String(value ?? "")
  ).replace(/\r\n?/g, "\n");
  const lines = sourceText.split("\n").map((line) => line.trim());
  if (kind === "experience") {
    const result = [];
    let nextLineIsEmployer = false;
    for (const line of lines) {
      if (!line) continue;
      const marker = line.match(/^(?:[•●▪◦*]|[-–])\s+(.+)$/);
      if (marker) {
        result.push({ type: "bullet", text: marker[1].trim() });
        nextLineIsEmployer = false;
        continue;
      }
      const titleFirst = line.match(TITLE_FIRST_DATES);
      if (titleFirst) {
        result.push({
          type: "subheading",
          text: `${titleFirst[1].trim()}, ${titleFirst[2].trim()}`,
        });
        if (titleFirst[3]?.trim()) {
          result.push({ type: "bullet", text: titleFirst[3].trim() });
          nextLineIsEmployer = false;
        } else nextLineIsEmployer = true;
        continue;
      }
      if (EXPERIENCE_DATE_START.test(line)) {
        result.push({ type: "subheading", text: line });
        nextLineIsEmployer = true;
        continue;
      }
      if (nextLineIsEmployer) {
        result.push({
          type: ACTION_LINE.test(line) ? "bullet" : "paragraph",
          text: line,
        });
        nextLineIsEmployer = false;
        continue;
      }
      if (ACTION_LINE.test(line)) result.push({ type: "bullet", text: line });
      else if (result.length && result.at(-1).type !== "subheading")
        result.at(-1).text += ` ${line}`;
      else result.push({ type: "paragraph", text: line });
    }
    return result;
  }
  if (kind === "bullet")
    return lines
      .filter(Boolean)
      .map((line) => ({
        type: "bullet",
        text: line.replace(/^(?:[•●▪◦*]|[-–])\s+/, "").trim(),
      }));
  const groups = sourceText
    .split(/\n\s*\n+/)
    .map((group) =>
      group
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    )
    .filter((group) => group.length);
  return groups.flatMap((group) => {
    const blocks = [];
    for (const line of group) {
      const marker = line.match(/^(?:[•●▪◦*]|[-–])\s+(.+)$/);
      if (marker) blocks.push({ type: "bullet", text: marker[1].trim() });
      else if (blocks.at(-1)?.type === "bullet")
        blocks.at(-1).text += ` ${line}`;
      else if (blocks.at(-1)?.type === "paragraph")
        blocks.at(-1).text += ` ${line}`;
      else blocks.push({ type: "paragraph", text: line });
    }
    return blocks;
  });
}

function normalizedExperienceBlocks(value, version = 0) {
  const structured =
    Array.isArray(value) &&
    value.length &&
    value.every((block) => block && typeof block === "object");
  const blocks = structured
    ? value
        .map((block) => ({
          type: ["paragraph", "bullet", "subheading"].includes(block?.type)
            ? block.type
            : "paragraph",
          text: clean(block?.text),
        }))
        .filter((block) => block.text)
    : resumeBlocksFromText(value, "experience");
  if (
    Number(version) >= 1 ||
    blocks.some((block) => block.type === "subheading")
  )
    return blocks;
  return resumeBlocksFromText(
    blocks.map((block) => block.text),
    "experience",
  );
}

export function documentBlocks(section, kind = "paragraph") {
  const normalize = (blocks) =>
    blocks.flatMap((block) => {
      const type = ["paragraph", "bullet", "subheading"].includes(block?.type)
        ? block.type
        : "paragraph";
      const text = String(block?.text ?? "")
        .replace(/\r\n?/g, "\n")
        .trim();
      if (!text) return [];
      if (type === "paragraph") {
        const paragraphs = text
          .split(/\n\s*\n+/)
          .map((group) =>
            group
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .join(" "),
          )
          .filter(Boolean);
        return section?.heading === "Education and training"
          ? paragraphs.flatMap((value) =>
              splitDatedEducationEntries(value).map((entry) => ({
                type,
                text: entry,
              })),
            )
          : paragraphs.map((value) => ({ type, text: value }));
      }
      if (type === "bullet" && section?.heading === "Experience")
        return splitRunOnExperienceBullet(text).map((value) => ({
          type,
          text: value,
        }));
      return [
        {
          type,
          text: text
            .split(/\n\s*\n+/)
            .map((group) =>
              group
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean)
                .join(" "),
            )
            .join(" "),
        },
      ];
    });
  if (Array.isArray(section?.blocks)) return normalize(section.blocks);
  if (Array.isArray(section?.items))
    return section.items
      .map((item) => ({
        type: "bullet",
        text: [clean(item.label), clean(item.detail)]
          .filter(Boolean)
          .join(": "),
      }))
      .filter((block) => block.text);
  return resumeBlocksFromText(section?.text || "", kind);
}

export function coverLetterBlockRole(blocks, index) {
  const values = (blocks || []).map((block) => clean(block?.text));
  if (index === 0 && /^dear\b/i.test(values[index] || "")) return "salutation";
  const closingIndex = values.findIndex(
    (value, i) =>
      i > 0 &&
      /^(?:sincerely|respectfully|best regards|kind regards|regards|best),?$/i.test(
        value,
      ),
  );
  if (index === closingIndex) return "signoff";
  if (closingIndex >= 0 && index > closingIndex) return "signature";
  return "body";
}

export function splitDocumentContact(value) {
  return String(value ?? "")
    .split(/\s*(?:·|•|\||\r?\n)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

// A street address is unnecessary on a typical résumé and can wrap badly on
// a phone or a letter page. Keep the city, state and ZIP when the boundary is
// unambiguous; leave anything else untouched rather than guessing.
export function publicationContactParts(value) {
  return splitDocumentContact(value).map((part) => {
    const city = part.match(/,\s*([^,]+),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/);
    return city ? `${city[1].trim()}, ${city[2]} ${city[3]}` : part;
  });
}

export function splitExperienceHeading(value) {
  const text = clean(value).replace(/\s+/g, " ");
  const startDate = text.match(
    /^((?:(?:0?[1-9]|1[0-2])\s*\/\s*)?(?:19|20)\d{2}\s*(?:(?:to|[-–])\s*(?:(?:(?:0?[1-9]|1[0-2])\s*\/\s*)?(?:19|20)\d{2}|present|current))?)\s+(.+)$/i,
  );
  if (startDate)
    return { title: startDate[2].trim(), dates: startDate[1].trim() };
  const endDate = text.match(
    /^(.+?),\s*((?:(?:0?[1-9]|1[0-2])\s*\/\s*)?(?:19|20)\d{2}\s*(?:(?:to|[-–])\s*(?:(?:(?:0?[1-9]|1[0-2])\s*\/\s*)?(?:19|20)\d{2}|present|current))?)$/i,
  );
  return endDate
    ? { title: endDate[1].trim(), dates: endDate[2].trim() }
    : { title: text, dates: "" };
}

export function splitExperienceEmployerLocation(value) {
  const text = clean(value).replace(/\s+/g, " ");
  const match = text.match(
    /^(.+?),\s*([A-Z]{2})(?:\s+(\d{5}(?:-\d{4})?))?\s+(.+)$/,
  );
  if (!match) return null;
  return {
    employer: match[4].trim(),
    location: `${match[1].trim()}, ${match[2]}${match[3] ? ` ${match[3]}` : ""}`,
  };
}

const RESUME_ACTION_VERB =
  /^(?:Built|Coordinated|Created|Deliver(?:ed)?|Develop(?:ed)?|Directed|Established|Facilitated|Guided|Implemented|Improved|Increased|Led|Managed|Maintained|Oversaw|Provided|Reduced|Researched|Supported|Wrote)\b/;

function splitRunOnExperienceBullet(value) {
  return String(value ?? "")
    .replace(/\s+(?=[A-Z][a-z]+\b)/g, "\n")
    .split("\n")
    .reduce((parts, part) => {
      const text = part.trim();
      if (!text) return parts;
      if (
        parts.length &&
        RESUME_ACTION_VERB.test(text) &&
        !/[.!?:;]$/.test(parts.at(-1))
      )
        parts.push(text);
      else if (parts.length) parts[parts.length - 1] += ` ${text}`;
      else parts.push(text);
      return parts;
    }, []);
}

function splitDatedEducationEntries(value) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const dateRange =
    /(?:(?:0?[1-9]\s*\/\s*)?(?:19|20)\d{2})\s*[–—-]\s*(?:(?:0?[1-9]\s*\/\s*)?(?:19|20)\d{2}|present|current)/gi;
  const matches = [...text.matchAll(dateRange)];
  if (matches.length < 2) return [text];
  return matches
    .map((match, index) =>
      text
        .slice(
          match.index,
          index + 1 < matches.length ? matches[index + 1].index : text.length,
        )
        .trim(),
    )
    .filter(Boolean);
}

export function documentBlocksText(blocks = []) {
  return blocks
    .map((block) => clean(block?.text))
    .filter(Boolean)
    .join("\n");
}

function coverExperienceStatement(value) {
  const text = clean(value);
  const gerund = gerundEvidence(text);
  if (gerund) return `My experience includes ${gerund}`;
  const match = text.match(
    /^(.+?)(?:,\s*(\d{4}(?:\s+to\s+\d{4})?))?\.\s+(.+)$/,
  );
  if (!match || /^i\b/i.test(text)) return text;
  const role = match[1].replace(/^(?:a|an|the)\s+/i, "").trim();
  const years = match[2] ? ` from ${match[2]}` : "";
  const actions = match[3].charAt(0).toLowerCase() + match[3].slice(1);
  return `In a ${role.toLowerCase()} role${years}, I ${actions}`;
}

function interviewDraftSentence(value) {
  const text = clean(value).replace(/[.!?]+$/, "");
  if (!text) return "";
  if (/^i\b/i.test(text)) return `${text}.`;
  const statement = coverExperienceStatement(text);
  return statement !== text
    ? `${statement}.`
    : `I have experience with ${text.charAt(0).toLowerCase()}${text.slice(1)}.`;
}

const ambiguousInstitutionAge = (value) =>
  /\b(?:campus|school|company|organization),?\s+serving\b.{0,80}\bfor\s+\d+\+?\s+years\b/i.test(
    value,
  );

export function coverRoleParagraphs(facts, job, preferredMatches = []) {
  const source = facts.resume.experience_blocks?.length
    ? facts.resume.experience_blocks
    : facts.experience;
  const groups = [];
  for (const block of normalizedExperienceBlocks(
    source,
    facts.resume.experience_format_version,
  )) {
    if (block.type === "subheading") {
      groups.push({
        role: splitExperienceHeading(block.text).title,
        employer: "",
        actions: [],
      });
    } else if (
      groups.length &&
      block.type === "paragraph" &&
      !groups.at(-1).actions.length
    ) {
      const detail = splitExperienceEmployerLocation(block.text);
      if (detail) groups.at(-1).employer = detail.employer;
    } else if (
      groups.length &&
      block.type === "bullet" &&
      !isIncompleteEvidence(block.text, true) &&
      !ambiguousInstitutionAge(block.text) &&
      firstPersonEvidence(block.text)
    ) {
      groups.at(-1).actions.push(block.text);
    }
  }
  const ranked = groups
    .map((group, index) => ({
      ...group,
      index,
      actions: group.actions
        .map((value, order) => ({
          value,
          order,
          relevance: documentEvidenceScore(value, job, order),
        }))
        .sort((a, b) => b.relevance - a.relevance || a.order - b.order),
    }))
    .filter((group) => group.actions.length)
    .sort((a, b) => {
      const preferred = (group) =>
        preferredMatches.findIndex(
          (item) =>
            item.record.role === group.role &&
            item.record.employer === group.employer,
        );
      const ap = preferred(a),
        bp = preferred(b);
      return (
        (bp >= 0 ? 20 - bp : 0) - (ap >= 0 ? 20 - ap : 0) ||
        b.actions[0].relevance - a.actions[0].relevance ||
        a.index - b.index
      );
    })
    .slice(0, 3);
  return ranked
    .map((group) => {
      // Keep each example with its actual employer. Never blend achievements from
      // different roles into one apparently continuous story.
      const preferredAction = preferredMatches.find(
        (item) =>
          item.record.role === group.role &&
          item.record.employer === group.employer,
      )?.record.text;
      const chosen = [...group.actions]
        .sort(
          (a, b) =>
            Number(b.value === preferredAction) -
              Number(a.value === preferredAction) || b.relevance - a.relevance,
        )
        .slice(0, 3)
        .map((item) => firstPersonEvidence(item.value))
        .filter(Boolean);
      if (!chosen.length) return "";
      const actionText = (value) =>
        value.replace(/^I\s+/i, "").replace(/[.!?]+$/, "");
      const context = group.role
        ? `In my role as ${group.role}${group.employer ? ` at ${group.employer}` : ""}, `
        : group.employer
          ? `At ${group.employer}, `
          : "";
      const narrative = chosen
        .map(
          (item, index) =>
            `${index ? "I also " : "I "}${actionText(item).replace(/^([a-z])/, (_, letter) => letter.toLowerCase())}.`,
        )
        .join(" ");
      return {
        role: group.role,
        employer: group.employer,
        text: context + narrative,
        score: group.actions[0]?.relevance || 0,
      };
    })
    .filter(Boolean);
}

const NEED_FAMILIES = [
  {
    label: "compliance and audit readiness",
    test: /compliance|regulat|audit|licens|credential|documentation|personnel records/gi,
  },
  {
    label: "operating processes and accountability",
    test: /operat|process|workflow|standard|accountab|performance|playbook|procedure/gi,
  },
  {
    label: "developing and supporting teams",
    test: /coach|develop|mentor|training|staff|hiring|leader|manager|teacher/gi,
  },
  {
    label: "planning and growth",
    test: /expan|growth|launch|open|start.up|forecast|strateg|replicat/gi,
  },
  {
    label: "data and reporting",
    test: /data|metric|measure|dashboard|projection|analysis|report|records/gi,
  },
  {
    label: "budget and financial oversight",
    test: /budget|payroll|finance|funding|grant|financial/gi,
  },
  {
    label: "service and stakeholder relationships",
    test: /client|customer|patient|family|stakeholder|partner|retention|satisfaction/gi,
  },
];

function postingNeeds(job) {
  const source = [job?.requirements, job?.description]
    .filter(Boolean)
    .join("\n");
  const candidates = source
    .split(/\n|(?<=[.!?])\s+/)
    .map((value) => value.replace(/^[\s•●▪◦*-]+/, "").trim())
    .filter((value) => value.length >= 24 && value.length <= 260)
    .filter(
      (value) =>
        !/^(?:about|benefits|we offer|our commitment|equal opportunity|salary|compensation|apply|job requirements|preferred|required)\b/i.test(
          value,
        ),
    )
    .filter(
      (value) =>
        !/\b(?:reporting directly to|reports to|this role is hired|the company|we are growing|our mission)\b/i.test(
          value,
        ),
    );
  return candidates
    .map((text, index) => ({
      text,
      index,
      family: NEED_FAMILIES.map((family, familyIndex) => ({
        family,
        familyIndex,
        hits: (text.match(family.test) || []).length,
      })).sort((a, b) => b.hits - a.hits)[0],
    }))
    .filter(
      (item) =>
        item.family?.hits >= 1 &&
        /\b(?:lead|manage|oversee|develop|build|maintain|support|coordinate|ensure|drive|implement|direct|improve|own|create|prepare|monitor|provide|deliver|partner|work|record|plan|run|set|hire|coach|conduct|serve|establish)\b/i.test(
          item.text,
        ),
    )
    .slice(0, 50);
}

export function coverMatchPlan(job, facts) {
  const source = facts.resume.experience_blocks?.length
    ? facts.resume.experience_blocks
    : facts.experience;
  const records = [];
  let role = "";
  let employer = "";
  for (const block of normalizedExperienceBlocks(
    source,
    facts.resume.experience_format_version,
  )) {
    if (block.type === "subheading") {
      role = splitExperienceHeading(block.text).title;
      employer = "";
    } else if (block.type === "paragraph" && !employer)
      employer = splitExperienceEmployerLocation(block.text)?.employer || "";
    else if (
      block.type === "bullet" &&
      !isIncompleteEvidence(block.text, true) &&
      firstPersonEvidence(block.text)
    )
      records.push({ role, employer, text: block.text });
  }
  const needs = postingNeeds(job);
  const pairs = [];
  for (const need of needs)
    for (const record of records) {
      const needTerms = new Set(documentTerms(need.text));
      const evidenceTerms = new Set(documentTerms(record.text));
      const overlap = [...evidenceTerms].filter((term) =>
        needTerms.has(term),
      ).length;
      const familyHits = (record.text.match(need.family.family.test) || [])
        .length;
      const evidence = documentEvidenceScore(record.text, job);
      const score =
        overlap * 3 +
        Math.min(2, familyHits) * 2 +
        Math.min(6, Math.max(0, evidence) / 3) +
        (record.employer ? 1 : 0);
      if (score >= 7 && overlap >= 1 && familyHits)
        pairs.push({ need, record, score });
    }
  pairs.sort((a, b) => b.score - a.score || a.need.index - b.need.index);
  const selected = [];
  const organization = (value) => factKey(String(value || "").split("/")[0]);
  for (const pair of pairs) {
    if (selected.some((item) => item.record.text === pair.record.text))
      continue;
    if (
      selected.length &&
      selected.some(
        (item) =>
          organization(item.record.employer) ===
          organization(pair.record.employer),
      ) &&
      pairs.some(
        (item) =>
          organization(item.record.employer) !==
            organization(pair.record.employer) &&
          !selected.some((chosen) => chosen.record.text === item.record.text),
      )
    )
      continue;
    selected.push(pair);
    if (selected.length === 3) break;
  }
  return selected;
}

function buildCoverLetter(job, facts) {
  const title = clean(job?.title) || "the position";
  const employer = clean(job?.employer) || "the organization";
  const matches = coverMatchPlan(job, facts);
  const body = coverRoleParagraphs(facts, job, matches).map((item, index) => {
    if (index !== 0) return item.text;
    const match = matches.find(
      (candidate) =>
        candidate.record.role === item.role &&
        candidate.record.employer === item.employer,
    );
    return match
      ? `The posting emphasizes ${match.need.family.family.label}. ${item.text}`
      : item.text;
  });
  const fallback = !body.length
    ? relevantExperience(facts, job)
        .slice(0, 3)
        .map(firstPersonEvidence)
        .filter(Boolean)
    : [];
  const experienceLabels = coverRoleParagraphs(facts, job, matches).map(
    (item) =>
      [item.role, item.employer && `at ${item.employer}`]
        .filter(Boolean)
        .join(" "),
  );
  const background = naturalList(experienceLabels);
  const opening = `I am writing to apply for the ${title} position at ${employer}.${background ? ` My background includes ${background}.` : ""}`;
  // No unsupported statement about why the person wants this employer, no
  // invented accomplishment, and no padding when the profile is sparse.
  const coverBlocks = [
    { type: "paragraph", text: "Dear Hiring Team," },
    { type: "paragraph", text: opening },
    ...[...body, ...fallback]
      .filter(Boolean)
      .map((text) => ({ type: "paragraph", text })),
    {
      type: "paragraph",
      text: "Thank you for your time and consideration. I look forward to the possibility of speaking with you.",
    },
    ...(NAME(facts.profile, facts.resume)
      ? [
          { type: "paragraph", text: "Sincerely," },
          { type: "paragraph", text: NAME(facts.profile, facts.resume) },
        ]
      : []),
  ];
  const sections = [
    {
      heading: "Cover letter",
      text: documentBlocksText(coverBlocks),
      blocks: coverBlocks,
    },
  ];
  return sections;
}

// These are explicit, high-consequence requirements. A matching word in the
// posting is never converted into an applicant claim. The review only asks the
// person to add evidence if they actually have it.
export function documentReview(job, profile, refinements = {}) {
  const facts = profileFacts(profile, refinements);
  const posting = clean(`${job?.description || ""} ${job?.requirements || ""}`);
  if (posting.length < 100)
    return [
      "Job description unavailable. Review the posting before using this letter.",
    ];
  const applicant = clean(
    [
      facts.resume.experience,
      facts.resume.summary,
      facts.resume.skills,
      facts.resume.education,
      facts.resume.projects,
      facts.experience.join(" "),
    ].join(" "),
  ).toLowerCase();
  const checks = [
    [
      /significant healthcare operations leadership|healthcare operations leadership/i,
      /healthcare operations|clinical operations|hospital operations/i,
      "Healthcare operations leadership",
    ],
    [
      /marketplace-tested|operated inside a marketplace|multi-sided business/i,
      /marketplace|multi-sided business|two-sided marketplace/i,
      "Marketplace experience",
    ],
    [
      /elite ai builder|building agents|agentic systems/i,
      /built? (?:ai )?agents?|agentic systems|claude code|ai tooling/i,
      "Building AI tools",
    ],
    [
      /healthcare hr compliance|personnel records compliance|pace,? medicare/i,
      /healthcare (?:hr|workforce|personnel) compliance|pace|medicare/i,
      "Healthcare workforce compliance",
    ],
  ];
  return checks
    .filter(
      ([requirement, evidence]) =>
        requirement.test(posting) && !evidence.test(applicant),
    )
    .map(([, , label]) => label)
    .slice(0, 2);
}

function inferJobFamily(job) {
  const roleText =
    `${job?.title || ""} ${job?.description || ""} ${job?.requirements || ""}`.toLowerCase();
  const text = `${roleText} ${matchFacts(job).join(" ")}`.toLowerCase();
  if (
    /\b(nurse|nursing|rn|clinician|physician|therapist|medical assistant|patient care|triage)\b/.test(
      String(job?.title || "").toLowerCase(),
    )
  )
    return "clinical";
  if (
    /front desk|reception|appointment|client-management|scheduling|coordinator/.test(
      text,
    )
  )
    return "frontdesk";
  if (/customer|guest|retail|sales|service|beauty|cashier|barista/.test(text))
    return "service";
  if (/stock|warehouse|inbound|inventory|order|fulfillment/.test(text))
    return "operations";
  if (/assistant|administrative|office|data entry|records/.test(text))
    return "office";
  return "general";
}

export function makeInterviewQuestions(job) {
  const family = inferJobFamily(job);
  const evidence = matchFacts(job);
  const hasCustomerEvidence = evidence.some((item) =>
    /customer|guest|client|service|payment/i.test(item),
  );
  const toolsEvidence = evidence.find((item) =>
    /tools?|systems?|software|scheduling|client-management/i.test(item),
  );
  const practice = [
    {
      id: "introduction",
      heading: "Introduce yourself",
      question:
        "Could you tell me about yourself and what interests you in this role?",
      guidance:
        "Keep it brief. Share relevant experience or skills, connect them to the role, and mention your interest only in your own words.",
      profileFact: "",
    },
  ];

  if (family === "clinical") {
    const roleText =
      `${job?.title || ""} ${job?.description || ""} ${job?.requirements || ""}`.toLowerCase();
    if (/triage|telehealth|telephone/.test(roleText))
      practice.push({
        id: "clinical-triage",
        heading: "Clinical assessment and escalation",
        question:
          "This role includes telephone or telehealth triage. How do you assess a patient’s concern, document the information, and decide when to escalate?",
        guidance:
          "Use a real example. Explain how you gathered and documented relevant information, followed the applicable protocol and your scope of practice, and escalated concerns when needed. Do not include identifying patient details.",
        profileFact: "",
      });
    else
      practice.push({
        id: "clinical-assessment",
        heading: "Patient assessment and care",
        question:
          "Tell me about a time you assessed a patient’s needs and planned or coordinated care.",
        guidance:
          "Use a real example. Describe the need, your role, the assessment and actions you personally took, and the outcome. Do not include identifying patient details.",
        profileFact: "",
      });
    practice.push({
      id: "clinical-communication",
      heading: "Explaining health information",
      question:
        "Tell me about a time you explained health or safety information to a patient, employee, or family member.",
      guidance:
        "Choose a real example. Explain what information the person needed, how you communicated it, and what happened. Leave out identifying details.",
      profileFact: "",
    });
  } else if (
    family === "frontdesk" ||
    family === "service" ||
    hasCustomerEvidence
  ) {
    practice.push({
      id: "customer-example",
      heading: "Helping a customer or client",
      question:
        "Tell me about a time a customer or client needed help. What was happening, what did you do, and how did it turn out?",
      guidance:
        "Use one specific example from work, school, volunteering, or a project. Explain the customer’s need, your responsibility, the actions you personally took, and the result. If there was no measurable result, say what changed or what you learned.",
      profileFact: "",
    });
  }

  if (family !== "clinical" && family !== "frontdesk" && family !== "office") {
    practice.push({
      id: "busy-period",
      heading: "Working through a busy period",
      question:
        "Tell me about a time you had several things to do during a busy period. How did you decide what to do first?",
      guidance:
        "Choose one real example. Explain the priorities, the steps you personally took, how you kept the work accurate, and what happened.",
      profileFact: "",
    });
  }

  if (toolsEvidence || family === "frontdesk" || family === "office") {
    if (practice.length < 3)
      practice.push({
        id: "systems-accuracy",
        heading: "Learning tools and keeping details accurate",
        question: toolsEvidence
          ? "This role uses scheduling or client-management tools. Tell me about a time you learned a new system or kept important details organized."
          : "Tell me about a time you had to learn a new tool or process and keep the details accurate.",
        guidance:
          "If you have used a similar tool, name only the one you actually used and explain how you checked your work. If you have not, be direct about that and describe how you learn and verify a new process.",
        profileFact: toolsEvidence || "",
      });
  }

  const choices = [
    ["day", "What does a typical day look like in this role?"],
    [
      "success",
      "What would you hope the person in this role has learned or handled confidently in the first month?",
    ],
  ];
  return {
    family,
    practice,
    choices,
    sources:
      family === "clinical"
        ? CONTENT_GUIDANCE.clinicalInterview
        : CONTENT_GUIDANCE.interview,
  };
}

export function makeInterviewGuide(
  job,
  answers = {},
  questions = makeInterviewQuestions(job),
  profile,
  refinements = {},
) {
  const facts = profileFacts(profile, refinements);
  questions = questions?.practice ? questions : makeInterviewQuestions(job);
  const evidence = matchFacts(job);
  const sections = [
    {
      heading: "Role",
      items: [
        clean(job?.title),
        clean(job?.employer),
        clean(job?.location_text),
        clean(job?.compensation_text),
      ]
        .filter(Boolean)
        .map((detail) => ({ label: "", detail })),
    },
  ];

  sections.push({
    heading: "Before you go",
    items: [
      { label: "", detail: "Review the main duties in the posting." },
      {
        label: "",
        detail:
          "Choose one or two real examples that relate to the duties in this role.",
      },
      {
        label: "",
        detail:
          "Practice aloud in your own words. Focus on what you did and what happened.",
      },
    ],
  });

  for (const item of questions.practice) {
    const candidates = relevantExperience(facts, {
      title: item.question,
      description: item.guidance,
      requirements: item.profileFact,
    });
    const profileFact = interviewProfileEvidence(item, candidates);
    sections.push({
      heading: item.heading,
      id: item.id,
      question: item.question,
      guidance: item.guidance,
      profileFact,
    });
  }

  if (questions.choices.length)
    sections.push({
      heading: "Questions for the employer",
      items: questions.choices.map(([, question]) => ({
        label: "",
        detail: question,
      })),
    });

  const confirm = (Array.isArray(job?.score_risks) ? job.score_risks : [])
    .map(factText)
    .filter(Boolean)
    .slice(0, 3);
  if (confirm.length)
    sections.push({
      heading: "Confirm before deciding",
      items: confirm.map((item) => ({ label: "", detail: item })),
    });

  return sections;
}

export function buildJobDocuments(
  job,
  profile,
  refinements,
  packet,
  interviewQuestions,
  interviewAnswers,
) {
  const facts = profileFacts(profile, refinements);
  const coverContext = packet?.answers || {};
  const candidate = candidateEvidenceModel({
    ...facts,
    // A reason for applying belongs to this application packet. Profile-level
    // values are retained only as a backwards-compatible fallback for older
    // saved records, never written by the current workspace.
    applicationIntent: clean(
      coverContext.application_intent || facts.applicationIntent,
    ),
    applicationPerspective: clean(
      coverContext.application_perspective || facts.applicationPerspective,
    ),
  });
  const application = buildApplicationPacket({ job, candidate });
  const qualityMessages = [
    ...application.editorial_plan.critical_gaps.map(
      (item) =>
        `Missing evidence for a required qualification: ${item.requirement.text}`,
    ),
    ...application.editorial_plan.priority_gaps
      .slice(0, 3)
      .map(
        (item) =>
          `No supporting evidence for this priority: ${item.requirement.text}`,
      ),
    ...application.review.defects
      .filter(
        (item) =>
          item.severity === "high" &&
          !["critical-evidence-gap", "priority-coverage"].includes(item.code),
      )
      .map((item) => item.detail || item.code.replaceAll("-", " ")),
    ...(application.editorial_plan.cover_readiness === "needs_cover_context"
      ? application.editorial_plan.cover_context_missing.map(
          (item) => `Cover letter needs ${item}.`,
        )
      : []),
  ];
  const questions = interviewQuestions?.practice
    ? interviewQuestions
    : makeInterviewQuestions(job);
  const documentsBlocked = application.review.status === "not_ready";
  const coverBlocked =
    documentsBlocked ||
    application.editorial_plan.cover_readiness !== "ready_for_editorial_review";
  const documents = [
    {
      key: "resume",
      title: `${clean(job?.title) || "Job"} résumé`,
      review: qualityMessages,
      readiness: application.review.status,
      audit: application,
      // A blocked packet keeps its private audit, but never exposes a draft that
      // could be mistaken for an employer-facing document or exported elsewhere.
      sections: documentsBlocked ? [] : application.resume,
      guidance: CONTENT_GUIDANCE.resume,
    },
    {
      key: "cover",
      title: `${clean(job?.title) || "Job"} cover letter`,
      review: qualityMessages,
      readiness: coverBlocked ? "not_ready" : application.review.status,
      audit: application,
      sections: [
        ...(!coverBlocked && NAME(facts.profile, facts.resume)
          ? [{ heading: "Name", text: NAME(facts.profile, facts.resume) }]
          : []),
        ...(!coverBlocked && facts.resume.contact
          ? [{ heading: "Contact", text: clean(facts.resume.contact) }]
          : []),
        ...(coverBlocked ? [] : application.cover),
      ],
      guidance: CONTENT_GUIDANCE.cover,
    },
    {
      key: "guide",
      title: `${clean(job?.title) || "Job"} interview guide`,
      sections: makeInterviewGuide(
        job,
        interviewAnswers || packet?.answers?.interview_prep || {},
        questions,
        profile,
        refinements,
      ),
      guidance: questions.sources || CONTENT_GUIDANCE.interview,
    },
  ];
  return documents.map((doc) => {
    const saved = packet?.answers?.documents?.[doc.key];
    const sections = doc.sections.map((section) => {
      const edited = saved?.sections?.[section.heading];
      const original = saved?.base?.[section.heading];
      const savedBlocks = saved?.content?.[section.heading];
      if (Array.isArray(savedBlocks)) {
        const savedText =
          typeof edited === "string" ? edited : documentBlocksText(savedBlocks);
        // Refresh unchanged generated copy while preserving actual user edits.
        if (typeof original !== "string" || savedText !== original)
          return {
            ...section,
            text: undefined,
            items: undefined,
            blocks: documentBlocks({ blocks: savedBlocks }),
          };
      }
      if (typeof edited === "string" && edited !== original)
        return {
          ...section,
          text: undefined,
          items: undefined,
          blocks: resumeBlocksFromText(
            edited,
            doc.key === "resume" && section.heading === "Relevant skills"
              ? "bullet"
              : "paragraph",
          ),
        };
      if (section.blocks)
        return {
          ...section,
          blocks: documentBlocks(
            section,
            doc.key === "resume" && section.heading === "Relevant skills"
              ? "bullet"
              : "paragraph",
          ),
        };
      return {
        ...section,
        text: clean(section.text),
        items: Array.isArray(section.items)
          ? section.items.map((item) => ({
              ...item,
              label: clean(item.label),
              detail: clean(item.detail),
            }))
          : undefined,
      };
    });
    return { ...doc, sections };
  });
}

function candidateEvidenceModel(facts) {
  const source = facts.resume.experience_blocks?.length
    ? facts.resume.experience_blocks
    : facts.experience;
  const roles = [];
  const orphanBlocks = [];
  for (const block of normalizedExperienceBlocks(
    source,
    facts.resume.experience_format_version,
  )) {
    if (block.type === "subheading") {
      const heading = splitExperienceHeading(block.text);
      roles.push({
        id: `role-${roles.length + 1}`,
        title: heading.title,
        dates: heading.dates,
        employer: "",
        location: "",
        source: `resume.experience.role[${roles.length}]`,
        claims: [],
      });
    } else if (
      roles.length &&
      block.type === "paragraph" &&
      !roles.at(-1).employer &&
      !roles.at(-1).claims.length
    ) {
      const detail = splitExperienceEmployerLocation(block.text);
      if (detail) {
        roles.at(-1).employer = detail.employer;
        roles.at(-1).location = detail.location;
      } else roles.at(-1).employer = clean(block.text);
    } else if (roles.length && block.type === "bullet") {
      for (const text of clean(block.text)
        .split(/(?<=[.!?])\s+(?=[A-Z])/)
        .map(clean)
        .filter(Boolean)) {
        if (ambiguousInstitutionAge(text) || isIncompleteEvidence(text, true))
          continue;
        roles
          .at(-1)
          .claims.push({
            text,
            source: `${roles.at(-1).source}.claims[${roles.at(-1).claims.length}]`,
            confidence: "verified-import",
          });
      }
    } else {
      orphanBlocks.push(block);
    }
  }
  if (orphanBlocks.length) {
    const generic = {
      id: `role-${roles.length + 1}`,
      title: "",
      dates: "",
      employer: "",
      location: "",
      source: "resume.experience.unstructured",
      blocks: orphanBlocks,
      claims: [],
    };
    for (const block of orphanBlocks.filter((block) => block.type === "bullet"))
      for (const text of clean(block.text)
        .split(/(?<=[.!?])\s+(?=[A-Z])/)
        .map(clean)
        .filter(Boolean)) {
        if (!isIncompleteEvidence(text, true))
          generic.claims.push({
            text,
            source: `${generic.source}.claims[${generic.claims.length}]`,
            confidence: "verified-import",
          });
      }
    roles.unshift(generic);
  }
  const educationBlocks = publicationEducation(
    Array.isArray(facts.resume.education_blocks) &&
      facts.resume.education_blocks.length
      ? facts.resume.education_blocks
      : resumeBlocksFromText(facts.education, "paragraph"),
  );
  return createCandidateEvidenceModel({
    name: NAME(facts.profile, facts.resume),
    contact: facts.resume.contact,
    headline: facts.resume.headline,
    applicationIntent: facts.applicationIntent,
    applicationPerspective: facts.applicationPerspective,
    roles,
    standaloneFacts: [
      ...facts.tasks.map((text, index) => ({
        text: TASK_LABELS[text] || text,
        source: `profile.tasks[${index}]`,
        confidence: "user-statement",
      })),
      ...facts.skills.map((text, index) => ({
        text,
        source: `resume.skills[${index}]`,
        confidence: "verified-import",
      })),
    ],
    projects: facts.resume.projects_blocks?.length
      ? facts.resume.projects_blocks.map((block) => block.text)
      : facts.projects,
    education: educationBlocks.map((block) => block.text),
    certifications: facts.resume.certifications_blocks?.length
      ? facts.resume.certifications_blocks.map((block) => block.text)
      : facts.certifications,
  });
}

export function documentSectionText(section) {
  if (Array.isArray(section?.blocks)) return documentBlocksText(section.blocks);
  if (typeof section?.text === "string" && section.text) return section.text;
  if (Array.isArray(section?.items))
    return section.items
      .map((item) =>
        [clean(item.label), clean(item.detail)].filter(Boolean).join(": "),
      )
      .filter(Boolean)
      .join("\n");
  return "";
}

export function interviewItemsFromText(text) {
  return splitLines(text).map((line) => {
    const cleanLine = line.replace(/^[•●▪◦*\-]\s*/, "").trim();
    const match = cleanLine.match(/^([^:]{2,48}):\s*(.+)$/);
    return match
      ? { label: match[1], detail: match[2] }
      : { label: "", detail: cleanLine };
  });
}

// Keep a person's edits while replacing unchanged old generated copy with the new evidence-based version.
export function mergeDocumentSections(generated, saved, previousBase) {
  if (!Array.isArray(saved) || !saved.length) return generated;
  if (!Array.isArray(previousBase) || !previousBase.length) return saved;
  const savedByHeading = new Map(
    saved.map((section) => [section.heading, section]),
  );
  const baseByHeading = new Map(
    previousBase.map((section) => [section.heading, section]),
  );
  const merged = generated.map((section) => {
    if (section.heading === "Name") return section;
    const current = savedByHeading.get(section.heading);
    const base = baseByHeading.get(section.heading);
    return current && base && current.text !== base.text ? current : section;
  });
  for (const section of saved) {
    const base = baseByHeading.get(section.heading);
    const edited = base && section.text !== base.text;
    if (
      !generated.some((item) => item.heading === section.heading) &&
      (!base || edited)
    )
      merged.push(section);
  }
  return merged;
}

const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};
const safeName = (value) =>
  clean(value)
    .replace(/[^\p{L}\p{N}-]+/gu, "-")
    .replace(/^-|-$/g, "") || "Good-Work";

let pdfFontBytes;
async function loadPdfFontBytes() {
  if (pdfFontBytes) return pdfFontBytes;
  if (typeof window === "undefined") {
    const { readFile } = await import("node:fs/promises");
    const local = (file) =>
      readFile(
        new URL(
          `./node_modules/@expo-google-fonts/roboto/${file}`,
          import.meta.url,
        ),
      );
    pdfFontBytes = Promise.all([
      local("400Regular/Roboto_400Regular.ttf"),
      local("700Bold/Roboto_700Bold.ttf"),
      local("400Regular_Italic/Roboto_400Regular_Italic.ttf"),
    ]);
  } else {
    pdfFontBytes = Promise.all([
      import("@expo-google-fonts/roboto/400Regular/Roboto_400Regular.ttf?url"),
      import("@expo-google-fonts/roboto/700Bold/Roboto_700Bold.ttf?url"),
      import("@expo-google-fonts/roboto/400Regular_Italic/Roboto_400Regular_Italic.ttf?url"),
    ]).then(async ([regular, bold, italic]) =>
      Promise.all(
        [regular.default, bold.default, italic.default].map(async (url) =>
          new Uint8Array(await (await fetch(url)).arrayBuffer()),
        ),
      ),
    );
  }
  return pdfFontBytes;
}

export async function createJobDocumentWordBlob(title, sections, options = {}) {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    TextRun,
    LevelFormat,
    LevelSuffix,
  } = await import("docx");
  const children = [];
  const kind = options.kind || "guide";
  const name =
    sections.find((section) => section.heading === "Name")?.text ||
    options.name ||
    "";
  const contact =
    sections.find((section) => section.heading === "Contact")?.text ||
    options.contact ||
    "";
  const headline =
    sections.find((section) => section.heading === "Professional headline")
      ?.text || "";
  const bodySections = sections.filter(
    (section) =>
      !["Name", "Contact", "Professional headline"].includes(section.heading),
  );
  const contactParts = publicationContactParts(contact);
  const identityRule = {
    bottom: { style: BorderStyle.SINGLE, color: "EDC85C", size: 12, space: 8 },
  };
  const ruleOnName =
    !contactParts.length && !(kind === "resume" && headline)
      ? identityRule
      : undefined;
  const bulletLevels = [
    {
      reference: "good-work-guide-bullets",
      levels: [
        {
          level: 0,
          format: LevelFormat.BULLET,
          text: "•",
          suffix: LevelSuffix.SPACE,
          alignment: "left",
          style: { paragraph: { indent: { left: 180, hanging: 90 } } },
        },
        {
          level: 1,
          format: LevelFormat.BULLET,
          text: "◦",
          suffix: LevelSuffix.SPACE,
          alignment: "left",
          style: { paragraph: { indent: { left: 420, hanging: 140 } } },
        },
      ],
    },
  ];
  if (kind === "resume") {
    if (name)
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: name,
              bold: true,
              font: "Arial",
              size: name.length > 28 ? 36 : 44,
              color: "1E3B5B",
            }),
          ],
          alignment: AlignmentType.CENTER,
          spacing: { after: 60 },
          border: ruleOnName,
          ...(kind === "resume" ? { keepNext: true } : {}),
        }),
      );
    if (contactParts.length)
      children.push(
        new Paragraph({
          children: contactParts.flatMap((part, index) => [
            ...(index
              ? [new TextRun({ text: "  ·  ", size: 18, color: "81909b" })]
              : []),
            new TextRun({ text: part, size: 18, color: "536A7A" }),
          ]),
          alignment: AlignmentType.CENTER,
          spacing: { after: headline ? 45 : 100 },
          border: !headline ? identityRule : undefined,
          keepNext: Boolean(headline),
        }),
      );
    if (headline)
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: headline,
              bold: true,
              size: 20,
              color: "244D6A",
            }),
          ],
          alignment: AlignmentType.CENTER,
          spacing: { after: 105 },
          border: identityRule,
        }),
      );
  } else if (kind === "cover") {
    if (name)
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: name,
              bold: true,
              font: "Arial",
              size: name.length > 28 ? 36 : 44,
              color: "1E3B5B",
            }),
          ],
          alignment: AlignmentType.CENTER,
          spacing: { after: 60 },
          border: ruleOnName,
        }),
      );
    if (contactParts.length)
      children.push(
        new Paragraph({
          children: contactParts.flatMap((part, index) => [
            ...(index
              ? [new TextRun({ text: "  ·  ", size: 18, color: "81909b" })]
              : []),
            new TextRun({
              text: part,
              font: "Arial",
              size: 18,
              color: "536A7A",
            }),
          ]),
          alignment: AlignmentType.CENTER,
          spacing: { after: 185 },
          border: identityRule,
          ...(kind === "resume" && bodySections.length > 0
            ? { keepNext: true }
            : {}),
        }),
      );
  } else {
    children.push(
      new Paragraph({
        text: `GOOD WORK · ${title}`,
        heading: HeadingLevel.HEADING_1,
      }),
    );
  }
  for (const section of sections) {
    if (["Name", "Contact", "Professional headline"].includes(section.heading))
      continue;
    if (kind === "cover" && section.heading === "Cover letter") {
      const blocks = documentBlocks(section);
      for (const [index, block] of blocks.entries()) {
        const role = coverLetterBlockRole(blocks, index);
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: block.text,
                font: "Arial",
                size: 21,
                color: "253748",
                bold: role === "signature" && index === blocks.length - 1,
              }),
            ],
            spacing: {
              before: role === "body" && index === 1 ? 160 : 0,
              after:
                role === "salutation"
                  ? 160
                  : role === "signoff"
                    ? 20
                    : role === "signature"
                      ? 0
                      : 150,
              line: 276,
            },
            keepLines: true,
            widowControl: true,
          }),
        );
      }
      continue;
    }
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: section.heading.toUpperCase(),
            bold: true,
            font: "Arial",
            size: 21,
            color: "244D6A",
          }),
        ],
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 130, after: 55 },
        border: {
          bottom: {
            style: BorderStyle.SINGLE,
            color: "DCE4EA",
            size: 5,
            space: 3,
          },
        },
        keepNext: true,
      }),
    );
    if (Array.isArray(section.blocks)) {
      const blocks = documentBlocks(section);
      if (kind === "resume" && section.heading === "Relevant skills") {
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: blocks.map((block) => block.text).join("  ·  "),
                size: 20,
                color: "314F60",
              }),
            ],
            spacing: { after: 60, line: 245 },
            widowControl: true,
          }),
        );
        continue;
      }
      let insideRole = false;
      for (let index = 0; index < blocks.length; index++) {
        const block = blocks[index];
        if (
          block.type === "subheading" &&
          kind === "resume" &&
          section.heading === "Experience"
        ) {
          const role = splitExperienceHeading(block.text);
          const next = blocks[index + 1];
          const employer =
            next?.type === "paragraph"
              ? splitExperienceEmployerLocation(next.text)
              : null;
          insideRole = true;
          const longTitle = role.title.length + role.dates.length > 72;
          const longEmployer =
            employer &&
            employer.employer.length + employer.location.length > 68;
          children.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: role.title,
                  bold: true,
                  size: 22,
                  color: "1E3B5B",
                }),
                ...(role.dates
                  ? [
                      new TextRun({
                        text: `${longTitle ? "" : "   "}${role.dates}`,
                        break: longTitle ? 1 : undefined,
                        size: 18,
                        color: "647887",
                      }),
                    ]
                  : []),
                ...(employer
                  ? [
                      new TextRun({
                        text: employer.employer,
                        break: 1,
                        italics: true,
                        size: 19,
                        color: "314F60",
                      }),
                      new TextRun({
                        text: `${longEmployer ? "" : "   "}${employer.location}`,
                        break: longEmployer ? 1 : undefined,
                        size: 18,
                        color: "647887",
                      }),
                    ]
                  : []),
              ],
              spacing: { before: 95, after: employer ? 35 : 30 },
              keepNext: true,
              keepLines: true,
              widowControl: true,
            }),
          );
          if (employer) index++;
        } else if (
          block.type === "paragraph" &&
          kind === "resume" &&
          section.heading === "Experience" &&
          splitExperienceEmployerLocation(block.text)
        ) {
          const employer = splitExperienceEmployerLocation(block.text);
          children.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: employer.employer,
                  bold: true,
                  size: 20,
                  color: "314F60",
                }),
                new TextRun({
                  text: `   ${employer.location}`,
                  size: 18,
                  color: "536A7A",
                }),
              ],
              spacing: { after: 55 },
              keepNext: true,
            }),
          );
        } else if (block.type === "subheading")
          children.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: block.text,
                  bold: true,
                  size: 21,
                  color: "253748",
                }),
              ],
              spacing: { before: 100, after: 30 },
              keepNext: true,
            }),
          );
        else if (block.type === "bullet" && kind === "resume")
          children.push(
            new Paragraph({
              indent: { left: 180, hanging: 180 },
              children: [
                new TextRun({ text: "•  ", size: 21 }),
                new TextRun({ text: block.text, size: 21 }),
              ],
              spacing: { after: 0, line: 220 },
              widowControl: true,
            }),
          );
        else if (block.type === "bullet")
          children.push(
            new Paragraph({
              numbering: { reference: "good-work-guide-bullets", level: 0 },
              children: [new TextRun({ text: block.text, size: 21 })],
              spacing: { after: 40, line: 250 },
              widowControl: true,
            }),
          );
        else
          children.push(
            new Paragraph({
              children: [new TextRun({ text: block.text, size: 21 })],
              spacing: { after: 60, line: 250 },
              widowControl: true,
            }),
          );
      }
    } else if (Array.isArray(section.items)) {
      const parentLabels = new Set([
        "Question",
        "Review the job",
        "Choose examples",
        "Practice aloud",
        "Use STAR for experience questions",
        "About the questions below",
      ]);
      for (const item of section.items) {
        const isQuestion = item.label === "Question";
        const child =
          item.level === 1 ||
          (!parentLabels.has(item.label) &&
            ![
              "Questions to ask the employer",
              "Confirm before deciding",
            ].includes(section.heading));
        children.push(
          new Paragraph({
            bullet: { level: child ? 1 : 0 },
            numbering: {
              reference: "good-work-guide-bullets",
              level: child ? 1 : 0,
            },
            children: [
              new TextRun({
                text: item.label ? `${item.label}: ` : "",
                bold: true,
              }),
              ...(item.detail
                ? [
                    new TextRun({
                      text: item.detail,
                      bold: isQuestion || item.strongDetail,
                    }),
                  ]
                : []),
            ],
          }),
        );
      }
    } else {
      for (const line of String(section.text || "")
        .split(/\r?\n/)
        .filter(Boolean))
        children.push(new Paragraph({ children: [new TextRun(line)] }));
    }
  }
  const doc = new Document({
    creator: "Good Work",
    numbering: { config: bulletLevels },
    styles: {
      default: {
        document: {
          run: { font: "Arial", size: 19, color: "253748" },
          paragraph: { spacing: { after: 50, line: 235 } },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840 },
            margin: {
              top: 1080,
              right: kind === "resume" ? 840 : 1080,
              bottom: kind === "resume" ? 720 : 900,
              left: kind === "resume" ? 840 : 1080,
            },
          },
        },
        children,
      },
    ],
  });
  return Packer.toBlob(doc);
}

export async function downloadJobDocumentWord(title, sections, options = {}) {
  saveBlob(
    await createJobDocumentWordBlob(title, sections, options),
    `${safeName(title)}.docx`,
  );
}

export async function createJobDocumentPdfBlob(title, sections, options = {}) {
  // PDF is drawn from the same structured section model as the editor and
  // Word export. We deliberately do not convert DOCX in the browser: the
  // previous WASM converter could silently clip a short cover-letter header.
  const { PDFDocument, rgb } = await import("pdf-lib");
  const { default: fontkit } = await import("@pdf-lib/fontkit");
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regularBytes, boldBytes, italicBytes] = await loadPdfFontBytes();
  const regular = await pdf.embedFont(regularBytes);
  const bold = await pdf.embedFont(boldBytes);
  const italic = await pdf.embedFont(italicBytes);
  const kind = options.kind || "guide";
  const name =
    sections.find((section) => section.heading === "Name")?.text ||
    options.name ||
    "";
  const contact =
    sections.find((section) => section.heading === "Contact")?.text ||
    options.contact ||
    "";
  const headline =
    sections.find((section) => section.heading === "Professional headline")
      ?.text || "";
  const body = sections.filter(
    (section) =>
      !["Name", "Contact", "Professional headline"].includes(section.heading),
  );
  const pageSize = [612, 792];
  const margin = kind === "resume" ? 42 : 54;
  const bottom = kind === "resume" ? 42 : 54;
  const colors = {
    navy: rgb(30 / 255, 59 / 255, 91 / 255),
    ink: rgb(37 / 255, 55 / 255, 72 / 255),
    slate: rgb(83 / 255, 106 / 255, 122 / 255),
    muted: rgb(100 / 255, 120 / 255, 135 / 255),
    rule: rgb(220 / 255, 228 / 255, 234 / 255),
    gold: rgb(237 / 255, 200 / 255, 92 / 255),
  };
  let page;
  let y;
  const newPage = () => {
    page = pdf.addPage(pageSize);
    y = pageSize[1] - margin;
  };
  const textWidth = (text, font, size) => font.widthOfTextAtSize(text, size);
  const linesFor = (text, font, size, width) => {
    const lines = [];
    for (const raw of String(text || "").split(/\r?\n/)) {
      const words = raw.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && textWidth(candidate, font, size) > width) {
          lines.push(line);
          line = word;
        } else line = candidate;
      }
      if (line) lines.push(line);
    }
    return lines;
  };
  const ensure = (height) => {
    if (y - height < bottom) newPage();
  };
  const drawLines = (text, { font = regular, size = 10.5, color = colors.ink, width = pageSize[0] - margin * 2, lineHeight = 14, indent = 0, before = 0, after = 0, bullet = false } = {}) => {
    const lines = linesFor(text, font, size, width - indent - (bullet ? 12 : 0));
    ensure(before + lines.length * lineHeight + after);
    y -= before;
    lines.forEach((line, index) => {
      if (bullet && index === 0)
        page.drawText("•", { x: margin + indent, y: y - size, size, font: regular, color });
      page.drawText(line, {
        x: margin + indent + (bullet ? 12 : 0),
        y: y - size,
        size,
        font,
        color,
      });
      y -= lineHeight;
    });
    y -= after;
  };
  const drawRule = (color = colors.gold) => {
    page.drawLine({ start: { x: margin, y: y - 2 }, end: { x: pageSize[0] - margin, y: y - 2 }, thickness: 1, color });
    y -= 10;
  };
  const drawIdentity = () => {
    if (name) {
      const size = name.length > 28 ? 20 : 24;
      ensure(54);
      page.drawText(name, { x: (pageSize[0] - textWidth(name, bold, size)) / 2, y: y - size, size, font: bold, color: colors.navy });
      // Preserve a genuine visual gap between a long name and the contact row.
      // The extra breathing room prevents the header from looking like one line.
      y -= size + 9;
    }
    const parts = publicationContactParts(contact);
    if (parts.length) {
      const text = parts.join("  ·  ");
      const size = 8.5;
      page.drawText(text, { x: (pageSize[0] - textWidth(text, regular, size)) / 2, y: y - size, size, font: regular, color: colors.slate });
      y -= size + (kind === "cover" ? 11 : 6);
    }
    if (kind === "resume" && headline) {
      drawLines(headline, { font: bold, size: 9.5, color: colors.navy, lineHeight: 12, width: pageSize[0] - margin * 2, after: 4 });
    }
    if (name || parts.length || headline) drawRule();
  };
  newPage();
  if (kind === "resume" || kind === "cover") drawIdentity();
  else drawLines(`GOOD WORK · ${title}`, { font: bold, size: 16, color: colors.navy, after: 8 });
  for (const section of body) {
    if (kind === "cover" && section.heading === "Cover letter") {
      const blocks = documentBlocks(section);
      for (const [index, block] of blocks.entries()) {
        const role = coverLetterBlockRole(blocks, index);
        drawLines(block.text, {
          font: role === "signature" && index === blocks.length - 1 ? bold : regular,
          size: 10.5,
          lineHeight: 14,
          before: role === "body" && index === 1 ? 7 : 0,
          after: role === "salutation" ? 8 : role === "signoff" ? 1 : role === "signature" ? 0 : 8,
        });
      }
      continue;
    }
    ensure(28);
    y -= 6;
    page.drawText(section.heading.toUpperCase(), { x: margin, y: y - 10, size: 10, font: bold, color: colors.navy });
    y -= 15;
    page.drawLine({ start: { x: margin, y }, end: { x: pageSize[0] - margin, y }, thickness: 0.5, color: colors.rule });
    y -= 6;
    const blocks = Array.isArray(section.blocks) ? documentBlocks(section) : null;
    if (blocks) {
      if (kind === "resume" && section.heading === "Relevant skills") {
        drawLines(blocks.map((block) => block.text).join("  ·  "), { size: 9.5, color: colors.ink, lineHeight: 12.5, after: 2 });
        continue;
      }
      for (let index = 0; index < blocks.length; index++) {
        const block = blocks[index];
        if (kind === "resume" && section.heading === "Experience" && block.type === "subheading") {
          const role = splitExperienceHeading(block.text);
          const next = blocks[index + 1];
          const employer = next?.type === "paragraph" ? splitExperienceEmployerLocation(next.text) : null;
          drawLines([role.title, role.dates].filter(Boolean).join("  ·  "), { font: bold, size: 10.5, color: colors.navy, lineHeight: 13, before: 3, after: 0 });
          if (employer) {
            drawLines([employer.employer, employer.location].filter(Boolean).join("  ·  "), { font: italic, size: 9.5, color: colors.slate, lineHeight: 12, after: 2 });
            index++;
          }
        } else if (block.type === "subheading")
          drawLines(block.text, { font: bold, size: 10, color: colors.ink, lineHeight: 13, before: 3, after: 1 });
        else
          drawLines(block.text, { size: kind === "resume" ? 9.7 : 10.3, lineHeight: kind === "resume" ? 12.5 : 14, indent: block.type === "bullet" ? 4 : 0, bullet: block.type === "bullet", after: kind === "resume" ? 1 : 3 });
      }
    } else if (Array.isArray(section.items)) {
      for (const item of section.items)
        drawLines([clean(item.label), clean(item.detail)].filter(Boolean).join(": "), { size: 10, lineHeight: 13, bullet: true, after: 2 });
    } else drawLines(documentSectionText(section), { size: 10, lineHeight: 13, after: 3 });
  }
  const bytes = await pdf.save();
  return new Blob([bytes], { type: "application/pdf" });
}

export async function downloadJobDocumentPdf(title, sections, options = {}) {
  saveBlob(
    await createJobDocumentPdfBlob(title, sections, options),
    `${safeName(title)}.pdf`,
  );
}
