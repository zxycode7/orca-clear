## ADDED Requirements

### Requirement: 项目选择先于聊天

The desktop SHALL require an explicitly selected registered project before offering project conversations. It SHALL identify a project by its host and repository ID and display its folder path.

#### Scenario: 新用户第一次打开桌面

- **WHEN** the owner launches the desktop with an empty profile
- **THEN** the project folder picker is immediately actionable and the workbench setup guide opens only on request

#### Scenario: 首次进入已有两个同名项目

- **WHEN** the owner has two registered folders with the same display name and no saved selection
- **THEN** the owner sees both paths and must pick one before starting a direct or group conversation

#### Scenario: 切换和恢复项目

- **WHEN** the owner switches between projects and returns
- **THEN** only the selected project's conversations appear and an existing conversation retains its own draft

### Requirement: 会话和工作区的归属

The runtime SHALL reject creation of a projectless room, reject new posts to unassigned legacy rooms, and validate the owning project before reusing a task workspace.

#### Scenario: 无项目或归属错误

- **WHEN** a caller omits the project during creation, or a saved workspace belongs to another project
- **THEN** the operation fails without accepting work in another folder

#### Scenario: 从群查看工作成果

- **WHEN** the owner opens a conversation's files or its workbench
- **THEN** the application opens that conversation's working copy or the selected project's registered checkout

### Requirement: 项目内的消息与联系人

The client SHALL offer person-oriented direct and group conversations inside the selected project, including message history, member profiles, @ mentions and explicit access to work details.

#### Scenario: 联系人的项目单聊

- **WHEN** the owner chooses a contact and sends a message
- **THEN** the client opens the direct conversation for that contact in the chosen project, creating it there when needed
