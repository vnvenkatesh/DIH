
import React, { useState, useEffect, useRef } from 'react';
import SyntheticDataGenerator from './components/FieldExtractor';
import XPathExtractor from './components/XPathExtractor';
import DataMappingGenerator from './components/DataMappingGenerator';
import PdfCompare from './components/PdfCompare';
import PdfVisualCompare from './components/PdfVisualCompare';
import Cluster from './components/Cluster';
import { Squares2X2Icon } from './components/icons/Squares2X2Icon';
import { ArrowsRightLeftIcon } from './components/icons/ArrowsRightLeftIcon';
import { LinkIcon } from './components/icons/LinkIcon';
import { CodeBracketIcon } from './components/icons/CodeBracketIcon';
import { DocumentTextIcon } from './components/icons/DocumentTextIcon';
import { DevicePhoneMobileIcon } from './components/icons/DevicePhoneMobileIcon';
import ServerIcon from './components/icons/ServerIcon';
import HomeIcon from './components/icons/HomeIcon';
import LayoutRecommendation from './components/LayoutRecommendation';
import ApiDocs from './components/ApiDocs';
import Home from './components/Home';
import SettingsPage from './components/SettingsPage';
import Login from './components/Login';
import AccessibilityScorer from './components/AccessibilityScorer';
import { AccessibilityIcon } from './components/icons/AccessibilityIcon';
import TemplateAnalyser from './components/TemplateAnalyser';
import BusinessRulesExtractor from './components/BusinessRulesExtractor';
import { ClipboardRulesIcon } from './components/icons/ClipboardRulesIcon';
import TestCaseGenerator from './components/TestCaseGenerator';
import TestCaseIcon from './components/icons/TestCaseIcon';
import GhostDraftGenerator from './components/GhostDraftGenerator';
import PdfValidator from './components/PdfValidator';
import Base64Convert from './components/Base64Convert';
import PiiRedactor from './components/PiiRedactor';
import Flow from './components/Flow';
import FetchDoc from './components/FetchDoc';
import EffortEstimate from './components/EffortEstimate';
import Projects from './components/Projects';
import ProjectWorkspace from './components/ProjectWorkspace';
import PdfStudio from './components/PdfStudio';
import LLMWarning from './components/LLMWarning';
import UserMenu from './components/UserMenu';
import AiInUseIndicator from './components/AiInUseIndicator';
import HelpPage from './components/HelpPage';
import ChatAssistant from './components/ChatAssistant';
import { useAuth } from './contexts/AuthContext';
import { useSettings } from './contexts/SettingsContext';
import type { Theme, LLMProvider } from './contexts/SettingsContext';

type Tool = 'home' | 'projects' | 'projectWorkspace' | 'flow' | 'fetchDoc' | 'effortEstimate' | 'syntheticDataGenerator' | 'xpathExtractor' | 'dataMappingGenerator' | 'pdfCompare' | 'pdfVisualCompare' | 'cluster' | 'layoutRecommendation' | 'apiDocs' | 'accessibilityScorer' | 'templateAnalyser' | 'businessRulesExtractor' | 'testCaseGenerator' | 'ghostDraftGenerator' | 'pdfValidator' | 'base64Convert' | 'piiRedactor' | 'pdfStudio' | 'settings' | 'help';

interface NavItem {
  tool: Tool;
  label: string;
  description: string;
  icon: React.ReactNode;
}

interface NavGroup {
  type: 'group';
  label: string;
  icon: React.ReactNode;
  children: NavItem[];
}

type NavEntry = NavItem | NavGroup;

const GearIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
  </svg>
);

const LogoutIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 9V5.25A2.25 2.25 0 0 1 10.5 3h6a2.25 2.25 0 0 1 2.25 2.25v13.5A2.25 2.25 0 0 1 16.5 21h-6a2.25 2.25 0 0 1-2.25-2.25V15m-3 0-3-3m0 0 3-3m-3 3H15" />
  </svg>
);

const ACCELERATOR_TOOLS: Tool[] = [
  'flow', 'fetchDoc',
  'cluster', 'pdfCompare', 'pdfVisualCompare', 'dataMappingGenerator',
  'businessRulesExtractor', 'testCaseGenerator', 'syntheticDataGenerator', 'pdfValidator',
  'ghostDraftGenerator', 'layoutRecommendation', 'accessibilityScorer', 'templateAnalyser', 'xpathExtractor', 'piiRedactor',
];

// Tools that should NOT show the LLM warning banner
const NO_LLM_TOOLS: Tool[] = ['home', 'projects', 'projectWorkspace', 'settings', 'help', 'apiDocs', 'base64Convert', 'pdfStudio', 'effortEstimate'];

const App: React.FC = () => {
  const { user, logout, isLoading } = useAuth();
  const { saveSettings } = useSettings();
  const [activeTool, setActiveTool] = useState<Tool>('home');
  const [filesToCompare, setFilesToCompare] = useState<[File, File] | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(!user);
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);
  const [fetchDocInit, setFetchDocInit] = useState<{ url: string; bearerToken: string; jsonBody: string } | null>(null);

  // Hydrate SettingsContext (and localStorage) from the user's DB preferences on login.
  // This ensures services that read from localStorage pick up the right keys.
  const hydratedUserId = useRef<number | null>(null);
  useEffect(() => {
    if (user && hydratedUserId.current !== user.id) {
      hydratedUserId.current = user.id;
      saveSettings({
        theme: user.theme as Theme,
        llmProvider: user.llmProvider as LLMProvider,
        geminiApiKey: user.geminiApiKey,
        claudeApiKey: user.claudeApiKey,
        openaiApiKey: user.openaiApiKey,
        geminiModel: user.geminiModel,
        claudeModel: user.claudeModel,
        openaiModel: user.openaiModel,
      });
      setSidebarCollapsed(false);
    }
    if (!user) {
      hydratedUserId.current = null;
      setSidebarCollapsed(true);
    }
  }, [user?.id]);

  // Public Home: unauthenticated visitors see Home only; any other navigation opens Login
  // and, after a successful sign-in, lands on the tool they asked for.
  const [showLogin, setShowLogin] = useState(false);
  const [pendingTool, setPendingTool] = useState<Tool | null>(null);

  useEffect(() => {
    if (user) {
      if (pendingTool) setActiveTool(pendingTool);
    } else {
      setActiveTool('home');
    }
    setPendingTool(null);
    setShowLogin(false);
  }, [user?.id]);

  const goTo = (tool: Tool | null) => {
    if (!user) {
      setPendingTool(tool && tool !== 'home' ? tool : null);
      setShowLogin(true);
      return;
    }
    if (tool) setActiveTool(tool);
  };

  const handleCompareRequest = (files: [File, File]) => {
    setFilesToCompare(files);
    setActiveTool('pdfCompare');
  };

  const handleCompareFilesConsumed = () => {
    setFilesToCompare(null);
  };

  // UI label → tool key lookup (for reference)
  // 'Dynamic Fields'          → dataMappingGenerator
  // 'Test Cases'              → testCaseGenerator
  // 'Test Data'               → syntheticDataGenerator
  // 'GhostDraft Template Build' → ghostDraftGenerator (under Build Automation)
  const navEntries: NavEntry[] = [
    {
      tool: 'projects',
      label: 'Projects',
      description: 'Persistent workspaces for CCM lifecycle',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z" />
        </svg>
      ),
    },
    {
      tool: 'pdfStudio' as Tool,
      label: 'DocuComp',
      description: 'Dynamic PDF generation from templates',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
        </svg>
      ),
    },
    { tool: 'cluster', label: 'Cluster', description: 'Group similar PDFs', icon: <Squares2X2Icon className="w-5 h-5" /> },
    { tool: 'pdfCompare', label: 'PDF AI Compare', description: 'AI-powered semantic diff', icon: <ArrowsRightLeftIcon className="w-5 h-5" /> },
    { tool: 'dataMappingGenerator', label: 'Dynamic Fields', description: 'Map fields to XSD schema', icon: <LinkIcon className="w-5 h-5" /> },
    { tool: 'businessRulesExtractor', label: 'Business Rules', description: 'Extract rules from form specs', icon: <ClipboardRulesIcon className="w-5 h-5" /> },
    {
      type: 'group' as const,
      label: 'Build Automation',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75a4.5 4.5 0 01-4.884 4.484c-1.076-.091-2.264.071-2.95.904l-7.152 8.684a2.548 2.548 0 11-3.586-3.586l8.684-7.152c.833-.686.995-1.874.904-2.95a4.5 4.5 0 016.336-4.486l-3.276 3.276a3.004 3.004 0 002.25 2.25l3.276-3.276c.256.565.398 1.192.398 1.852z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M4.867 19.125h.008v.008h-.008v-.008z" />
        </svg>
      ),
      children: [
        {
          tool: 'ghostDraftGenerator' as Tool,
          label: 'GhostDraft Template Build',
          description: 'Generate .gd document + sample XML',
          icon: (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 2C8.13 2 5 5.13 5 9v8l2-2 2 2 2-2 2 2 2-2 2 2V9c0-3.87-3.13-7-7-7z" />
            </svg>
          ),
        },
      ],
    },
    {
      type: 'group' as const,
      label: 'Quality Check',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      ),
      children: [
        {
          tool: 'pdfVisualCompare' as Tool,
          label: 'PDF Visual Compare',
          description: 'Visual page diff, no AI',
          icon: (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.964-7.178z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          ),
        },
        { tool: 'testCaseGenerator' as Tool, label: 'Test Cases', description: 'Generate test suite from rules CSV', icon: <TestCaseIcon className="w-5 h-5" /> },
        { tool: 'syntheticDataGenerator' as Tool, label: 'Test Data', description: 'Generate data from XSD', icon: <DocumentTextIcon className="w-5 h-5" /> },
      ],
    },
    {
      tool: 'pdfValidator',
      label: 'Output Validator',
      description: 'Validate output against data & test cases',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
        </svg>
      ),
    },
    { tool: 'layoutRecommendation', label: 'Layout Recommendation', description: 'AI layout suggestions', icon: <DevicePhoneMobileIcon className="w-5 h-5" /> },
    {
      type: 'group' as const,
      label: 'Forms Utilities',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
        </svg>
      ),
      children: [
        {
          tool: 'templateAnalyser' as Tool,
          label: 'Template Analyser',
          description: 'Metadata, regulations & sentiment',
          icon: (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25ZM6.75 12h.008v.008H6.75V12Zm0 3h.008v.008H6.75V15Zm0 3h.008v.008H6.75V18Z" />
            </svg>
          ),
        },
        {
          tool: 'accessibilityScorer' as Tool,
          label: 'Accessibility Check',
          description: 'Score PDF accessibility compliance',
          icon: <AccessibilityIcon className="w-5 h-5" />,
        },
        {
          tool: 'base64Convert' as Tool,
          label: 'Base64 Convert',
          description: 'Encode files to base64 or decode base64 to files',
          icon: (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="m6.75 7.5 3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0 0 21 18V6a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 6v12a2.25 2.25 0 0 0 2.25 2.25Z" />
            </svg>
          ),
        },
        {
          tool: 'piiRedactor' as Tool,
          label: 'PII Detector & Redactor',
          description: 'Find and redact personal data in PDFs',
          icon: (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
            </svg>
          ),
        },
      ],
    },
    { tool: 'xpathExtractor', label: 'XPath Extractor', description: 'Extract data to XML XPaths', icon: <CodeBracketIcon className="w-5 h-5" /> },
    {
      tool: 'flow',
      label: 'Flows',
      description: 'Chained multi-accelerator pipelines',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5h16.5m-16.5 0a2.25 2.25 0 0 1-2.25-2.25V7.5A2.25 2.25 0 0 1 3.75 5.25h16.5A2.25 2.25 0 0 1 22.5 7.5v3.75a2.25 2.25 0 0 1-2.25 2.25m-16.5 0h16.5m-16.5 4.5h16.5a2.25 2.25 0 0 0 2.25-2.25v-3.75a2.25 2.25 0 0 0-2.25-2.25H3.75a2.25 2.25 0 0 0-2.25 2.25v3.75a2.25 2.25 0 0 0 2.25 2.25Z" />
        </svg>
      ),
    },
    {
      tool: 'fetchDoc' as Tool,
      label: 'FetchDoc',
      description: 'Lightweight HTTP API client',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9.004 9.004 0 0 0 8.716-6.747M12 21a9.004 9.004 0 0 1-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 0 1 7.843 4.582M12 3a8.997 8.997 0 0 0-7.843 4.582m15.686 0A11.953 11.953 0 0 1 12 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0 1 21 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0 1 12 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 0 1 3 12c0-1.605.42-3.113 1.157-4.418" />
        </svg>
      ),
    },
    {
      tool: 'effortEstimate' as Tool,
      label: 'Effort Estimate',
      description: 'Estimate hours by role',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 15.75V18m-7.5-6.75h.008v.008H8.25v-.008zm0 2.25h.008v.008H8.25V13.5zm0 2.25h.008v.008H8.25v-.008zm0 2.25h.008v.008H8.25V18zm2.498-6.75h.007v.008h-.007v-.008zm0 2.25h.007v.008h-.007V13.5zm0 2.25h.007v.008h-.007v-.008zm0 2.25h.007v.008h-.007V18zm2.504-6.75h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V13.5zm0 2.25h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V18zm2.498-6.75h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V13.5zM8.25 6h7.5v2.25h-7.5V6zM12 2.25c-1.892 0-3.758.11-5.593.322C5.307 2.7 4.5 3.65 4.5 4.757V19.5a2.25 2.25 0 002.25 2.25h10.5a2.25 2.25 0 002.25-2.25V4.757c0-1.108-.806-2.057-1.907-2.185A48.507 48.507 0 0012 2.25z" />
        </svg>
      ),
    },
  ];

  const activeItem: NavItem | null = (() => {
    for (const entry of navEntries) {
      if ('type' in entry && entry.type === 'group') {
        const found = (entry as NavGroup).children.find(c => c.tool === activeTool);
        if (found) return found;
      } else {
        const item = entry as NavItem;
        if (item.tool === activeTool) return item;
      }
    }
    return null;
  })();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900">
        <svg className="w-8 h-8 text-indigo-400 animate-spin" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
      </div>
    );
  }

  if (!user && showLogin) {
    return <Login onBack={() => { setShowLogin(false); setPendingTool(null); }} />;
  }

  if (user && activeTool === 'pdfStudio') {
    return <PdfStudio onBack={() => setActiveTool('home')} onOpenFetchDoc={(init) => { setFetchDocInit(init); setActiveTool('fetchDoc'); }} />;
  }

  return (
    <div className="min-h-screen flex font-sans text-slate-800 dark:text-slate-200">
      {/* ── Left Sidebar ── */}
      <aside className={`${sidebarCollapsed ? 'w-16' : 'w-72'} flex-shrink-0 flex flex-col bg-slate-900 dark:bg-slate-950 text-white h-screen sticky top-0 overflow-hidden transition-[width] duration-300 ease-in-out`}>

        {/* Branding */}
        <div className={`flex-shrink-0 border-b border-slate-700 ${sidebarCollapsed ? 'px-2 pt-4 pb-3' : 'px-4 pt-6 pb-5'}`}>
          {sidebarCollapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                onClick={() => { if (user) setActiveTool('home'); }}
                className="w-10 h-10 rounded-xl bg-indigo-500 flex items-center justify-center shadow-lg shadow-indigo-900/50 hover:bg-indigo-400 transition-colors"
                aria-label="Go to home"
              >
                <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1 1 .03 2.798-1.414 2.798H4.213c-1.444 0-2.414-1.798-1.414-2.798L4.8 15.3" />
                </svg>
              </button>
              <button
                onClick={() => setSidebarCollapsed(false)}
                className="w-8 h-6 rounded flex items-center justify-center text-slate-500 hover:text-white hover:bg-slate-800 transition-colors"
                aria-label="Expand sidebar"
                title="Expand sidebar"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-start">
                <button
                  onClick={() => { if (user) setActiveTool('home'); }}
                  className="flex items-center gap-3 flex-1 text-left group"
                  aria-label="Go to home"
                >
                  <div className="w-10 h-10 rounded-xl bg-indigo-500 flex items-center justify-center flex-shrink-0 shadow-lg shadow-indigo-900/50 group-hover:bg-indigo-400 transition-colors">
                    <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1 1 .03 2.798-1.414 2.798H4.213c-1.444 0-2.414-1.798-1.414-2.798L4.8 15.3" />
                    </svg>
                  </div>
                  <h1 className="text-lg font-extrabold text-white leading-snug group-hover:text-indigo-200 transition-colors">
                    Document<br />
                    <span className="whitespace-nowrap"><span className="text-amber-400 group-hover:text-amber-300 transition-colors">Intelligence</span> Hub</span>
                  </h1>
                </button>
                <button
                  onClick={() => setSidebarCollapsed(true)}
                  className="flex-shrink-0 w-7 h-7 rounded flex items-center justify-center text-slate-500 hover:text-white hover:bg-slate-800 transition-colors mt-1.5"
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7" />
                  </svg>
                </button>
              </div>
              <p className="mt-3 text-xs text-slate-400 leading-relaxed">
                AI-powered tools for customer communication management.
              </p>
            </>
          )}
        </div>

        {/* Navigation */}
        <nav className={`flex-1 overflow-y-auto py-4 space-y-1 ${sidebarCollapsed ? 'px-2' : 'px-3'}`}>
          {sidebarCollapsed ? (
            navEntries.map((entry) => {
              if ('type' in entry && (entry as NavGroup).type === 'group') {
                const group = entry as NavGroup;
                const childTools = group.children.map(c => c.tool);
                const isActive = childTools.includes(activeTool);
                return (
                  <button
                    key={`group-${group.label}`}
                    onClick={() => {
                      setSidebarCollapsed(false);
                      setExpandedGroups(prev => { const next = new Set(prev); next.add(group.label); return next; });
                    }}
                    className={`w-full flex items-center justify-center p-3 rounded-lg transition-all duration-150 ${
                      isActive ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                    }`}
                    title={group.label}
                  >
                    {group.icon}
                  </button>
                );
              }
              const { tool, label, description, icon } = entry as NavItem;
              return (
                <button
                  key={tool}
                  onClick={() => goTo(tool)}
                  className={`w-full flex items-center justify-center p-3 rounded-lg transition-all duration-150 ${
                    activeTool === tool ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                  title={description || label}
                  aria-current={activeTool === tool ? 'page' : undefined}
                >
                  {icon}
                </button>
              );
            })
          ) : (
            navEntries.map((entry, idx) => {
              if ('type' in entry && (entry as NavGroup).type === 'group') {
                const group = entry as NavGroup;
                const childTools = group.children.map(c => c.tool);
                const isExpanded = expandedGroups.has(group.label) || childTools.includes(activeTool);
                return (
                  <div key={`group-${group.label}`}>
                    <button
                      onClick={() => {
                        if (!user) { goTo(null); return; }
                        setExpandedGroups(prev => {
                          const next = new Set(prev);
                          if (next.has(group.label)) next.delete(group.label); else next.add(group.label);
                          return next;
                        });
                      }}
                      className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-left transition-all duration-150 group text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <span className="mt-0.5 flex-shrink-0 text-slate-500 group-hover:text-indigo-400 transition-colors">
                        {group.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium leading-tight">{group.label}</span>
                      </span>
                      <svg className={`w-3.5 h-3.5 flex-shrink-0 transition-transform duration-150 ${isExpanded ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                    {isExpanded && (
                      <div className="mt-0.5 ml-2 pl-2 border-l-2 border-slate-700 space-y-0.5">
                        {group.children.map(({ tool, label, description, icon }) => (
                          <button
                            key={tool}
                            onClick={() => goTo(tool)}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-all duration-150 group ${
                              activeTool === tool
                                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40'
                                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                            }`}
                            title={description}
                            aria-current={activeTool === tool ? 'page' : undefined}
                          >
                            <span className={`flex-shrink-0 transition-colors ${activeTool === tool ? 'text-indigo-200' : 'text-slate-500 group-hover:text-indigo-400'}`}>
                              {icon}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-sm font-medium leading-tight">{label}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }
              const { tool, label, description, icon } = entry as NavItem;
              return (
                <button
                  key={tool}
                  onClick={() => goTo(tool)}
                  className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-left transition-all duration-150 group ${
                    activeTool === tool
                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                  title={description}
                  aria-current={activeTool === tool ? 'page' : undefined}
                >
                  <span className={`flex-shrink-0 transition-colors ${activeTool === tool ? 'text-indigo-200' : 'text-slate-500 group-hover:text-indigo-400'}`}>
                    {icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium leading-tight">{label}</span>
                  </span>
                </button>
              );
            })
          )}
        </nav>

        {/* Sidebar Footer */}
        <div className={`flex-shrink-0 border-t border-slate-700 ${sidebarCollapsed ? 'px-2 py-3 flex justify-center' : 'px-4 py-3'}`}>
          {sidebarCollapsed ? (
            <span className="text-[10px] text-slate-600" title="Designed by Deloitte">D</span>
          ) : (
            <span className="text-xs text-slate-500">Designed by Deloitte</span>
          )}
        </div>
      </aside>

      {/* ── Floating title — visible when sidebar is collapsed ── */}
      {sidebarCollapsed && (
        <div className="fixed left-[72px] top-4 z-30 pointer-events-none select-none">
          <h1 className="text-lg font-extrabold leading-snug text-slate-700 dark:text-white">
            Document<br />
            <span className="text-amber-500 dark:text-amber-400">Intelligence</span>{' '}
            <span>Hub</span>
          </h1>
        </div>
      )}

      {/* ── Fixed top-right controls ── */}
      <div className="fixed top-3 right-4 z-40 flex items-center gap-2">
        {user ? (
          <>
            <AiInUseIndicator />
            <UserMenu
              user={user}
              onSettings={() => setActiveTool('settings')}
              onApiDocs={() => setActiveTool('apiDocs')}
              onHelp={() => setActiveTool('help')}
              onLogout={logout}
            />
          </>
        ) : (
          <button
            onClick={() => goTo(null)}
            className="px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg shadow transition-colors"
          >
            Sign in
          </button>
        )}
      </div>

      {/* ── Right Content Area ── */}
      <div className="flex-1 flex flex-col min-w-0 bg-slate-50 dark:bg-slate-900">

        {/* Content Header — shown for tools only (not home or settings) */}
        {activeItem && (
          <header className="flex-shrink-0 flex items-center gap-4 px-8 py-5 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 shadow-sm">
            <div className="p-2 rounded-lg bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400">
              {activeItem.icon}
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white leading-tight">
                {activeItem.label}
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                {activeItem.description}
              </p>
            </div>
          </header>
        )}

        {/* Tool Content */}
        <main className="flex-1 overflow-y-auto p-6 md:p-8">
          {/* LLM warning — shown for accelerator tools when no key is configured */}
          {user && !NO_LLM_TOOLS.includes(activeTool) && (
            <LLMWarning onGoToSettings={() => setActiveTool('settings')} />
          )}

          <div data-tool="home" className={activeTool === 'home' ? '' : 'hidden'}>
            <Home onNavigate={(tool) => goTo(tool as Tool)} />
          </div>
          {user && (<>
          <div data-tool="projects" className={activeTool === 'projects' ? '' : 'hidden'}>
            <Projects
              onOpenProject={(id) => { setActiveProjectId(id); setActiveTool('projectWorkspace'); }}
              onGoToStorage={() => setActiveTool('settings')}
            />
          </div>
          <div data-tool="projectWorkspace" className={activeTool === 'projectWorkspace' ? '' : 'hidden'}>
            {activeProjectId != null && (
              <ProjectWorkspace
                projectId={activeProjectId}
                onBack={() => setActiveTool('projects')}
              />
            )}
          </div>
          <div data-tool="flow" className={activeTool === 'flow' ? '' : 'hidden'}>
            <Flow />
          </div>
          <div data-tool="fetchDoc" className={activeTool === 'fetchDoc' ? '' : 'hidden'}>
            <FetchDoc
              initialUrl={fetchDocInit?.url}
              initialBearerToken={fetchDocInit?.bearerToken}
              initialJsonBody={fetchDocInit?.jsonBody}
              initialMethod="POST"
            />
          </div>
          <div data-tool="effortEstimate" className={activeTool === 'effortEstimate' ? '' : 'hidden'}>
            <EffortEstimate />
          </div>
          <div data-tool="cluster" className={activeTool === 'cluster' ? '' : 'hidden'}>
            <Cluster onCompareRequest={handleCompareRequest} />
          </div>
          <div data-tool="pdfCompare" className={activeTool === 'pdfCompare' ? '' : 'hidden'}>
            <PdfCompare initialFiles={filesToCompare} onInitialFilesConsumed={handleCompareFilesConsumed} />
          </div>
          <div data-tool="pdfVisualCompare" className={activeTool === 'pdfVisualCompare' ? '' : 'hidden'}>
            <PdfVisualCompare />
          </div>
          <div data-tool="dataMappingGenerator" className={activeTool === 'dataMappingGenerator' ? '' : 'hidden'}>
            <DataMappingGenerator />
          </div>
          <div data-tool="xpathExtractor" className={activeTool === 'xpathExtractor' ? '' : 'hidden'}>
            <XPathExtractor />
          </div>
          <div data-tool="syntheticDataGenerator" className={activeTool === 'syntheticDataGenerator' ? '' : 'hidden'}>
            <SyntheticDataGenerator />
          </div>
          <div data-tool="layoutRecommendation" className={activeTool === 'layoutRecommendation' ? '' : 'hidden'}>
            <LayoutRecommendation />
          </div>
          <div data-tool="accessibilityScorer" className={activeTool === 'accessibilityScorer' ? '' : 'hidden'}>
            <AccessibilityScorer />
          </div>
          <div data-tool="templateAnalyser" className={activeTool === 'templateAnalyser' ? '' : 'hidden'}>
            <TemplateAnalyser />
          </div>
          <div data-tool="businessRulesExtractor" className={activeTool === 'businessRulesExtractor' ? '' : 'hidden'}>
            <BusinessRulesExtractor />
          </div>
          <div data-tool="testCaseGenerator" className={activeTool === 'testCaseGenerator' ? '' : 'hidden'}>
            <TestCaseGenerator />
          </div>
          <div data-tool="ghostDraftGenerator" className={activeTool === 'ghostDraftGenerator' ? '' : 'hidden'}>
            <GhostDraftGenerator />
          </div>
          <div data-tool="pdfValidator" className={activeTool === 'pdfValidator' ? '' : 'hidden'}>
            <PdfValidator />
          </div>
          <div data-tool="base64Convert" className={activeTool === 'base64Convert' ? '' : 'hidden'}>
            <Base64Convert />
          </div>
          <div data-tool="piiRedactor" className={activeTool === 'piiRedactor' ? '' : 'hidden'}>
            <PiiRedactor />
          </div>
          <div data-tool="apiDocs" className={activeTool === 'apiDocs' ? '' : 'hidden'}>
            <ApiDocs />
          </div>
          {activeTool === 'settings' && <SettingsPage />}
          {activeTool === 'help' && <HelpPage />}
          </>)}
        </main>
      </div>
      {user && (
        <ChatAssistant
          activeTool={activeTool}
          onNavigate={(t) => setActiveTool(t as Tool)}
          onSetting={(partial) => saveSettings(partial)}
        />
      )}
    </div>
  );
};

export default App;
