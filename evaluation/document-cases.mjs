const role = (title, dates, employer, location, bullets) =>
  [
    `${title}, ${dates}`,
    `${location} ${employer}`,
    ...bullets.map((text) => `• ${text}`),
  ].join("\n");

const makeProfile = ({
  name,
  contact = "candidate@example.invalid | 000-000-0000 | Southern California",
  headline = "",
  roles = [],
  skills = "",
  education = "",
  projects = "",
  certifications = "",
  notes = "",
  applicationIntent = "",
  applicationPerspective = "",
}) => ({
  display_name: name,
  constraints_json: {
    resume_profile: {
      name,
      contact,
      headline,
      experience: roles.join("\n\n"),
      skills,
      education,
      projects,
      certifications,
    },
    career_interests: { experience_notes: notes },
    application_intent: applicationIntent,
    application_perspective: applicationPerspective,
  },
});

export const documentCases = [
  {
    id: "senior-transfer-healthcare-gap",
    label: "Senior career change with critical domain gap",
    expected: "not_ready",
    profile: makeProfile({
      name: "Synthetic Candidate",
      headline: "Operations and Compliance Leader",
      roles: [
        role(
          "Director of Program Operations",
          "2021 to present",
          "Regional Learning Network",
          "Long Beach, CA",
          [
            "Directed operating standards and reporting across 11 school sites and five authorizers.",
            "Managed an $11.3 million grant portfolio and built multi-year enrollment projections for staffing and budgets.",
            "Coached school leaders on compliance, performance reviews, and corrective action plans.",
            "Led the launch of two new reporting workflows used across the organization.",
          ],
        ),
        role(
          "Founding Principal",
          "2018 to 2021",
          "Harbor Academy",
          "Anaheim, CA",
          [
            "Opened a new school program and established common procedures for enrollment, staffing, and family service.",
            "Supervised 24 employees and developed managers through weekly coaching and operating reviews.",
          ],
        ),
      ],
      skills:
        "Budget planning; compliance reporting; manager coaching; operational launches",
      education: "Master of Arts in Education, Western State University, 2016",
    }),
    job: {
      title: "Regional Director of Clinical Operations",
      employer: "Northstar Health",
      employer_context:
        "expanding access to coordinated outpatient care while maintaining patient-care quality",
      description:
        "Lead multi-site clinical operations across eight clinics. Develop clinic managers and establish common operating standards. Own operating metrics and regional budgets. Lead new clinic launches. Significant healthcare operations leadership is required, including experience managing clinical teams and patient-care quality.",
    },
  },
  {
    id: "direct-healthcare-operations",
    label: "Senior direct healthcare match",
    expected: "ready_for_human_review",
    profile: makeProfile({
      name: "Synthetic Candidate",
      applicationIntent:
        "I want to lead clinic operations where stronger manager support and consistent standards improve how patients access care.",
      applicationPerspective:
        "In my work, clear standards matter most when managers can use them to solve the practical access and staffing problems in front of their teams.",
      roles: [
        role(
          "Regional Clinic Operations Director",
          "2019 to present",
          "Community Care Partners",
          "Irvine, CA",
          [
            "Directed daily operations across nine outpatient clinics and standardized scheduling, staffing, and quality-review procedures.",
            "Managed a $14 million operating budget and monthly performance reviews with clinic managers.",
            "Coached 12 clinic managers and improved completion of operating action plans from 71% to 94%.",
            "Opened three new clinics on schedule and coordinated licensing, hiring, training, and launch readiness.",
          ],
        ),
        role(
          "Clinic Manager",
          "2015 to 2019",
          "Pacific Medical Group",
          "Costa Mesa, CA",
          [
            "Supervised 32 clinical and administrative employees and monitored patient-access and service metrics.",
            "Reduced appointment backlog by 18% through revised scheduling and referral workflows.",
          ],
        ),
      ],
      education:
        "Bachelor of Science in Health Administration, State University, 2015",
    }),
    job: {
      title: "Regional Director of Clinical Operations",
      employer: "Northstar Health",
      employer_context:
        "expanding access to coordinated outpatient care while maintaining patient-care quality",
      description:
        "Lead multi-site clinical operations across eight clinics. Develop clinic managers and establish common clinic standards. Own operating metrics and regional budgets. Lead new clinic launches and maintain patient-care quality and regulatory readiness. Healthcare operations leadership is required.",
    },
  },
  {
    id: "early-service",
    label: "Sparse early-career service profile",
    expected: "ready_for_human_review",
    profile: makeProfile({
      name: "Synthetic Candidate",
      applicationIntent:
        "I want a customer-facing role where I can build on the service and payment responsibilities I handle now.",
      applicationPerspective:
        "I pay attention to the small things that make a customer feel helped: a clear answer, an accurate transaction, and a service area that is ready when they arrive.",
      roles: [
        role(
          "Team Member",
          "2025 to present",
          "Seaside Yogurt",
          "Huntington Beach, CA",
          [
            "Helped customers choose products and resolved routine order questions.",
            "Processed payments and balanced the register at the end of assigned shifts.",
            "Restocked supplies and kept the service area organized during busy periods.",
          ],
        ),
      ],
      skills: "Customer service; payment processing; team support",
    }),
    job: {
      title: "Guest Service Associate",
      employer: "Coast Market",
      employer_context:
        "a neighborhood market that emphasizes dependable, welcoming service for regular customers",
      description:
        "Provide friendly customer service, process purchases accurately, answer guest questions, and keep the checkout area organized. Support teammates during busy periods. Previous retail experience is preferred but not required.",
    },
  },
  {
    id: "administrative-no-metrics",
    label: "Administrative career without metrics",
    expected: "ready_for_human_review",
    profile: makeProfile({
      name: "Synthetic Candidate",
      applicationIntent:
        "I want to support a public-service leadership team through organized, confidential, and dependable coordination.",
      applicationPerspective:
        "The support work I value most is the work that lets other people arrive prepared, find the right record, and follow through without avoidable delays.",
      roles: [
        role(
          "Administrative Coordinator",
          "2022 to present",
          "Community Arts Center",
          "Santa Ana, CA",
          [
            "Coordinate calendars, meeting materials, vendor records, and follow-up items for the leadership team.",
            "Maintain confidential files and review forms for completeness before processing.",
            "Respond to public inquiries and route requests to the appropriate program staff.",
          ],
        ),
      ],
      skills: "Microsoft 365; scheduling; records management",
    }),
    job: {
      title: "Executive Administrative Coordinator",
      employer: "Civic Services Group",
      employer_context:
        "a public-service organization where timely follow-through and careful records support program delivery",
      description:
        "Coordinate executive calendars and meetings, prepare accurate records, maintain confidential documents, and track follow-up items. Provide responsive service to internal and external stakeholders. Strong organization and Microsoft 365 experience are required.",
    },
  },
  {
    id: "technical-direct",
    label: "Technical direct match",
    expected: "ready_for_human_review",
    profile: makeProfile({
      name: "Synthetic Candidate",
      applicationIntent:
        "I want to build backend systems whose reliability helps people use day-to-day operating information with confidence.",
      applicationPerspective:
        "I care about the operational consequences of systems work: a release process only helps when the people relying on the data can trust it.",
      roles: [
        role(
          "Software Engineer",
          "2021 to present",
          "Cedar Systems",
          "Remote, CA",
          [
            "Built TypeScript services that process customer data and publish operational metrics.",
            "Reduced failed deployments by 31% through automated validation in GitHub Actions.",
            "Partnered with product and support teams to diagnose production issues and prioritize fixes.",
          ],
        ),
      ],
      skills: "TypeScript; SQL; GitHub; automated testing",
      education:
        "Bachelor of Science in Computer Science, Public University, 2021",
    }),
    job: {
      title: "Backend Software Engineer",
      employer: "Juniper Labs",
      employer_context:
        "a product team using dependable data systems to help customers make day-to-day operating decisions",
      description:
        "Build TypeScript backend services, design SQL data workflows, improve deployment reliability, and partner with product teams to resolve production issues. Experience with automated testing and GitHub workflows is required.",
    },
  },
  {
    id: "service-to-administrative",
    label: "Transferable service-to-administrative change",
    expected: "ready_for_human_review",
    profile: makeProfile({
      name: "Synthetic Candidate",
      applicationIntent:
        "I am moving toward office coordination because the scheduling, procedures, and follow-through parts of my shift-lead work are the work I want to deepen.",
      applicationPerspective:
        "I have learned that people feel the difference when schedules, handoffs, and follow-up are handled carefully, especially during a busy day.",
      roles: [
        role(
          "Shift Lead",
          "2022 to present",
          "Harbor Cafe",
          "Newport Beach, CA",
          [
            "Schedule shift coverage and coordinate daily opening and closing assignments.",
            "Train new employees on service procedures, payment systems, and record accuracy.",
            "Resolve customer concerns and document follow-up for the store manager.",
          ],
        ),
      ],
      skills: "Scheduling; training; customer service; payment systems",
    }),
    job: {
      title: "Office Services Coordinator",
      employer: "Westline Design",
      employer_context:
        "a design practice whose teams depend on organized internal service and clear handoffs",
      description:
        "Coordinate office schedules and service requests, maintain accurate records, support onboarding, and respond to employee questions. The coordinator follows consistent procedures and uses workplace systems to track completion.",
    },
  },
  {
    id: "malformed-posting",
    label: "Missing posting details",
    expected: "not_ready",
    profile: makeProfile({
      name: "Synthetic Candidate",
      roles: [
        role(
          "Program Coordinator",
          "2023 to present",
          "Example Group",
          "Irvine, CA",
          ["Coordinate program schedules and reports."],
        ),
      ],
    }),
    job: {
      title: "Program Manager",
      employer: "Unknown Employer",
      description: "Great opportunity. Apply now.",
    },
  },
  {
    id: "missing-license",
    label: "Critical license gap",
    expected: "not_ready",
    profile: makeProfile({
      name: "Synthetic Candidate",
      roles: [
        role(
          "Medical Office Coordinator",
          "2021 to present",
          "Neighborhood Clinic",
          "Orange, CA",
          [
            "Schedule patient appointments and maintain referral records.",
            "Coordinate follow-up requests with clinical staff.",
          ],
        ),
      ],
    }),
    job: {
      title: "Registered Nurse Care Manager",
      employer: "Connected Health",
      description:
        "Provide telehealth nursing assessment and care management. An active unrestricted RN license is required. Document clinical decisions, coordinate patient care, and escalate urgent concerns under nursing protocols.",
    },
  },
  {
    id: "extensive-executive",
    label: "Extensive executive history",
    expected: "ready_for_human_review",
    profile: makeProfile({
      name: "Synthetic Candidate",
      applicationIntent:
        "I want to lead regional operations where strong managers and common operating standards make essential services easier to reach.",
      applicationPerspective:
        "I have found that regional systems work best when managers have a shared operating baseline and the authority to address the needs of their own locations.",
      headline: "Chief Operating Officer",
      roles: [
        role(
          "Chief Operating Officer",
          "2018 to present",
          "Regional Service Alliance",
          "Los Angeles, CA",
          [
            "Directed operations across 26 locations and a $48 million annual budget.",
            "Developed 18 regional managers through quarterly performance and succession reviews.",
            "Reduced service-delivery variance by 22% after implementing common operating standards.",
            "Opened seven locations and integrated four acquired programs.",
          ],
        ),
        role(
          "Vice President of Operations",
          "2013 to 2018",
          "Civic Health Network",
          "Pasadena, CA",
          [
            "Managed operating metrics, budgets, and improvement plans across 14 sites.",
            "Led a service redesign that improved on-time delivery from 82% to 96%.",
          ],
        ),
        role(
          "Regional Operations Manager",
          "2008 to 2013",
          "Community Partners",
          "Glendale, CA",
          [
            "Supervised eight site managers and standardized monthly operating reviews.",
            "Coordinated annual budgets and staffing plans for regional programs.",
          ],
        ),
        role(
          "Site Manager",
          "2004 to 2008",
          "Community Partners",
          "Burbank, CA",
          ["Managed daily service operations and a team of 35 employees."],
        ),
      ],
      education:
        "Master of Business Administration, State University, 2012\nBachelor of Arts, Public University, 2004",
    }),
    job: {
      title: "Vice President of Regional Operations",
      employer: "National Access Network",
      employer_context:
        "a growing network of service locations working to make essential support easier to reach",
      description:
        "Lead operations across a national portfolio of service locations. Develop regional managers, own operating metrics and budgets, establish consistent operating standards, and lead new-site launches and integrations. Significant multi-site operations leadership is required.",
    },
  },
  {
    id: "long-name",
    label: "Long identity and dense header",
    expected: "ready_for_human_review",
    profile: makeProfile({
      name: "Synthetic Candidate With An Intentionally Long Name",
      applicationIntent:
        "I want to lead client operations that make multi-program support clearer and easier for people to navigate.",
      applicationPerspective:
        "For clients, coordination only feels successful when intake, follow-up, and records stay connected rather than becoming separate handoffs.",
      contact: "candidate@example.invalid | 000-000-0000 | Southern California",
      roles: [
        role(
          "Client Services Manager",
          "2020 to present",
          "Community Resource Collaborative",
          "Mission Viejo, CA",
          [
            "Manage client intake, scheduling, and service coordination across three programs.",
            "Coach six coordinators and review service records for accuracy.",
            "Built a shared tracking process that reduced overdue follow-up by 27%.",
          ],
        ),
      ],
    }),
    job: {
      title: "Client Operations Manager",
      employer: "Access Partners",
      employer_context:
        "an organization focused on making multi-program client support easier to navigate",
      description:
        "Manage client intake and service coordination across multiple programs. Coach coordinators, maintain accurate service records, monitor follow-up metrics, and improve operating processes. Experience leading client-service teams is required.",
    },
  },
];
